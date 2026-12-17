// Orbit motor: turns the spinning disc with a NEMA 17 stepper through a TMC2209 driver, inside WLED.
//
// The driver is in standalone (STEP/DIR) mode. The ESP32's LEDC peripheral makes the step pulses in hardware, so
// the motor turns smoothly even while WLED is busy drawing effects or answering the web page. loop() only ramps the
// speed up and down.
//
// Control, all through WLED's own JSON API:
//   POST /json/state  {"orbit":{"on":true,"rpm":6,"rev":false}}   "on" may also be "t" to toggle
//   GET  /json/state  -> "orbit":{"on":..,"rpm":..,"rev":..,"now":<current rpm, signed>}
// Because the motor lives in WLED's state, WLED presets saved while it runs also store its speed.
// The control page is served at http://<device>/orbit (see orbit_page.h).
//
// Settings (pins, microsteps, top speed, ramp, speed at power-on) are under Config > Usermods > orbit.

#include "wled.h"
#include "orbit_page.h"

#ifndef ESP32
  #error The Orbit motor usermod needs an ESP32.
#endif

class OrbitMotor : public Usermod {
  private:
    // ---- settings (saved in cfg.json) ----
    int8_t  stepPin = 25, dirPin = 26, enPin = 27;
    uint8_t microsteps = 16;     // must match the MS1/MS2 switches on the carrier board (see firmware/README.md)
    float   maxRpm = 60.0f;      // the page's slider and the API never go above this
    float   ramp = 10.0f;        // rpm gained or lost per second
    bool    invert = false;      // flips which way "forward" is
    bool    hold = false;        // keep the coils powered when stopped (holds the disc still, but the motor stays warm)
    bool    bootOn = false;      // start turning at power-on
    float   bootRpm = 6.0f;

    // ---- state (in /json/state) ----
    bool  on = false;
    float rpm = 6.0f;            // wanted speed, always >= 0
    bool  rev = false;           // wanted direction

    // ---- LED layout: ring (0-15) on GPIO 16, then strip 1 and strip 2 chained on GPIO 17 ----
    static const uint16_t RING_LEDS = 16, STRIP1_LEDS = 11;   // strip 2 gets the rest
    bool segsDone = false;

    // At start-up WLED makes one segment for the whole chain. Split it into
    // Ring, Strip 1 and Strip 2, unless a boot preset already set segments.
    void splitSegments() {
      if (strip.getSegmentsNum() >= 3) return;    // a boot preset already set them
      unsigned total = strip.getLengthTotal();
      if (total <= RING_LEDS + STRIP1_LEDS) return;
      JSONBufferGuard lock;
      if (!lock) { segsDone = false; return; }    // JSON buffer busy: try again next loop
      JsonObject root = pDoc->to<JsonObject>();
      JsonArray seg = root.createNestedArray("seg");
      const uint16_t start[3] = {0, RING_LEDS, (uint16_t)(RING_LEDS + STRIP1_LEDS)};
      const uint16_t stop[3]  = {RING_LEDS, (uint16_t)(RING_LEDS + STRIP1_LEDS), (uint16_t)total};
      const char* name[3] = {"Ring", "Strip 1", "Strip 2"};
      for (int i = 0; i < 3; i++) {
        JsonObject o = seg.createNestedObject();
        o["id"] = i; o["start"] = start[i]; o["stop"] = stop[i]; o["n"] = name[i]; o["on"] = true;
      }
      deserializeState(root, CALL_MODE_INIT);
    }

    // ---- running ----
    float    now = 0.0f;         // current speed in rpm; negative means reverse
    uint8_t  channel = 255;      // LEDC channel
    bool     pinsOk = false, initDone = false, pulsing = false;
    uint32_t lastTick = 0, lastFreq = 0;

    static constexpr uint8_t  LEDC_BITS = 10;            // 10 bits: from about 1 Hz up to about 78 kHz
    static constexpr uint32_t LEDC_HALF = 1u << (LEDC_BITS - 1);
    static constexpr float    FULL_STEPS = 200.0f;       // 1.8 degree motor
    static constexpr PinOwner OWNER = static_cast<PinOwner>(0x7E);

    static const char _name[];

    float clampRpm(float v) const { return v < 0 ? 0 : (v > maxRpm ? maxRpm : v); }

    void releasePins() {
      if (channel != 255) { ledcDetachPin(stepPin); PinManager::deallocateLedc(channel, 1); channel = 255; }
      if (pinsOk) {
        PinManager::deallocatePin(stepPin, OWNER);
        PinManager::deallocatePin(dirPin, OWNER);
        if (enPin >= 0) { digitalWrite(enPin, HIGH); PinManager::deallocatePin(enPin, OWNER); }
      }
      pinsOk = pulsing = false; lastFreq = 0;
    }

    void initPins() {
      releasePins();
      PinManagerPinType list[] = { { stepPin, true }, { dirPin, true }, { enPin, true } };
      if (!PinManager::allocateMultiplePins(list, enPin >= 0 ? 3 : 2, OWNER)) { DEBUG_PRINTLN(F("Orbit: pins busy")); return; }
      channel = PinManager::allocateLedc(1);
      if (channel == 255) { PinManager::deallocateMultiplePins(list, enPin >= 0 ? 3 : 2, OWNER); return; }
      pinMode(stepPin, OUTPUT); digitalWrite(stepPin, LOW);
      pinMode(dirPin, OUTPUT);
      if (enPin >= 0) { pinMode(enPin, OUTPUT); digitalWrite(enPin, HIGH); }   // TMC2209 EN is active low: high = off
      ledcSetup(channel, 1000, LEDC_BITS);
      ledcAttachPin(stepPin, channel);
      ledcWrite(channel, 0);
      pinsOk = true;
    }

    void driverOn(bool yes) { if (enPin >= 0) digitalWrite(enPin, yes ? LOW : HIGH); }

    // Make the step pulses match `now`.
    void apply() {
      if (!pinsOk) return;
      float speed = fabsf(now);
      uint32_t freq = (uint32_t)lroundf(speed / 60.0f * FULL_STEPS * microsteps);
      if (freq < 2) {                         // stopped
        if (pulsing) { ledcWrite(channel, 0); pulsing = false; lastFreq = 0; }
        driverOn(hold);
        return;
      }
      digitalWrite(dirPin, ((now < 0) != invert) ? HIGH : LOW);
      driverOn(true);
      if (freq != lastFreq) {
        if (ledcChangeFrequency(channel, freq, LEDC_BITS) == 0) {   // frequency out of range for LEDC
          ledcWrite(channel, 0); pulsing = false; lastFreq = 0; return;
        }
        lastFreq = freq;
      }
      if (!pulsing) { ledcWrite(channel, LEDC_HALF); pulsing = true; }
    }

  public:
    void setup() override {
      on = bootOn; rpm = clampRpm(bootRpm);
      initPins();
      server.on(F("/orbit"), HTTP_GET, [](AsyncWebServerRequest *request) {
        request->send(request->beginResponse_P(200, F("text/html"), (const uint8_t*)ORBIT_PAGE, strlen_P(ORBIT_PAGE)));
      });
      lastTick = millis();
      initDone = true;
    }

    void loop() override {
      uint32_t t = millis();
      if (!segsDone) { segsDone = true; splitSegments(); }
      if (t - lastTick < 10) return;
      float dt = (t - lastTick) / 1000.0f;
      lastTick = t;
      float target = on ? (rev ? -rpm : rpm) : 0.0f;
      float stepBy = ramp * dt;
      if (ramp <= 0 || fabsf(target - now) <= stepBy) now = target;
      else now += (target > now) ? stepBy : -stepBy;
      apply();
    }

    void addToJsonState(JsonObject& root) override {
      if (!initDone) return;
      JsonObject o = root[FPSTR(_name)];
      if (o.isNull()) o = root.createNestedObject(FPSTR(_name));
      o[F("on")] = on;
      o[F("rpm")] = rpm;
      o[F("rev")] = rev;
      o[F("now")] = roundf(now * 10.0f) / 10.0f;
      o[F("max")] = maxRpm;
    }

    void readFromJsonState(JsonObject& root) override {
      if (!initDone) return;
      JsonObject o = root[FPSTR(_name)];
      if (o.isNull()) return;
      JsonVariant v = o[F("on")];
      if (v.is<const char*>() && v.as<const char*>()[0] == 't') on = !on;
      else if (!v.isNull()) on = v.as<bool>();
      if (!o[F("rpm")].isNull()) rpm = clampRpm(o[F("rpm")].as<float>());
      v = o[F("rev")];
      if (v.is<const char*>() && v.as<const char*>()[0] == 't') rev = !rev;
      else if (!v.isNull()) rev = v.as<bool>();
    }

    void addToJsonInfo(JsonObject& root) override {
      JsonObject user = root[F("u")];
      if (user.isNull()) user = root.createNestedObject(F("u"));
      JsonArray a = user.createNestedArray(F("Motor"));
      if (!pinsOk) { a.add(F("pins not available")); return; }
      a.add(roundf(now * 10.0f) / 10.0f);
      a.add(F(" rpm"));
    }

    void addToConfig(JsonObject& root) override {
      JsonObject top = root.createNestedObject(FPSTR(_name));
      JsonArray pins = top.createNestedArray(F("pin"));
      pins.add(stepPin); pins.add(dirPin); pins.add(enPin);
      top[F("microsteps")] = microsteps;
      top[F("maxRpm")] = maxRpm;
      top[F("ramp")] = ramp;
      top[F("invert")] = invert;
      top[F("hold")] = hold;
      top[F("bootOn")] = bootOn;
      top[F("bootRpm")] = bootRpm;
    }

    bool readFromConfig(JsonObject& root) override {
      JsonObject top = root[FPSTR(_name)];
      int8_t s = stepPin, d = dirPin, e = enPin;
      bool ok = !top.isNull();
      ok &= getJsonValue(top[F("pin")][0], s, 25);
      ok &= getJsonValue(top[F("pin")][1], d, 26);
      ok &= getJsonValue(top[F("pin")][2], e, 27);
      ok &= getJsonValue(top[F("microsteps")], microsteps, 16);
      ok &= getJsonValue(top[F("maxRpm")], maxRpm, 60.0f);
      ok &= getJsonValue(top[F("ramp")], ramp, 10.0f);
      ok &= getJsonValue(top[F("invert")], invert, false);
      ok &= getJsonValue(top[F("hold")], hold, false);
      ok &= getJsonValue(top[F("bootOn")], bootOn, false);
      ok &= getJsonValue(top[F("bootRpm")], bootRpm, 6.0f);
      if (microsteps == 0) microsteps = 16;
      if (maxRpm <= 0) maxRpm = 60.0f;
      rpm = clampRpm(rpm);
      bool pinsChanged = s != stepPin || d != dirPin || e != enPin;
      if (initDone && pinsChanged) releasePins();     // let go of the old pins while their numbers are still known
      stepPin = s; dirPin = d; enPin = e;
      if (initDone && (pinsChanged || !pinsOk)) initPins();
      lastFreq = 0;                                   // microsteps may have changed: set the frequency again
      return ok;
    }

    void appendConfigData() override {
      oappend(F("addInfo('orbit:pin[]',0,'','STEP');"));
      oappend(F("addInfo('orbit:pin[]',1,'','DIR');"));
      oappend(F("addInfo('orbit:pin[]',2,'','EN');"));
      oappend(F("addInfo('orbit:microsteps',1,'1/x: must match the MS switches (16 = switches MS1 and MS2 on)');"));
      oappend(F("addInfo('orbit:ramp',1,'rpm per second');"));
      oappend(F("addInfo('orbit:hold',1,'keep the motor powered when stopped');"));
    }

    uint16_t getId() override { return USERMOD_ID_UNSPECIFIED; }
};

const char OrbitMotor::_name[] PROGMEM = "orbit";

static OrbitMotor orbit_motor;
REGISTER_USERMOD(orbit_motor);
