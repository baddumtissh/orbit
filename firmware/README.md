# Orbit electronics

The wiring diagram, the checks before powering up, firmware setup and troubleshooting are all in **[Orbit-electronics.pdf](Orbit-electronics.pdf)**.

[Orbit-electronics-with-protection.pdf](Orbit-electronics-with-protection.pdf) is the same guide with a 330 Ω resistor in the LED data line and a 1000 µF capacitor across the LED supply. Use it if the first LED dies or the LEDs flicker when the motor starts. Its source is `docs/orbit-electronics-with-protection.html`.

The PDF is printed from `docs/orbit-electronics.html`. Edit that file, then print it again: open it in Chrome, choose Print, then Save as PDF (A4, background graphics on).

Get WLED first (it is not in this repo), from `firmware/`:

```
git clone https://github.com/wled/WLED.git && cd WLED
git checkout 29b389df1c1aaec6ff53aea742d17063b985906c
ln -s ../platformio_override.ini platformio_override.ini
git apply ../wled-orbit-button.patch
```

Build and flash, from `firmware/WLED` with the ESP32 on USB:

```
~/.platformio/penv/bin/pio run -e orbit -t upload
```

Files:
- `orbit_motor/`: the WLED add-on that drives the motor, and the control page it serves at `/orbit`.
- `platformio_override.ini`: the build settings. `WLED/platformio_override.ini` links to it.
- `WLED/`: WLED 16.0.1 (not in the repo: clone it as above).
- `wled-orbit-button.patch`: adds an Orbit button to WLED's main page.
