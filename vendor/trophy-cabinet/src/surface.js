// What a part's surface is, for the studio render: does it emit light, is it metal (polished, or satin), is it clear.
// Set outright by the chat (the `surface` of a paint / add change), otherwise read from the words already on the
// part - the finish the chat gave it ("Glowing yellow-green", "Polished gold", "Clear polycarbonate", "Matte black")
// and, for lights, its name ("Plinth LED Tape"). Nothing else is inferred: a grey block is not assumed to be metal.
export const SURFACES = ["light", "metal", "satin", "clear", "matte", "gloss"];   // satin (satin or brushed metal) is only ever set outright

const LIGHT_FINISH = /\b(glow\w*|illuminat\w*|emissive|backlit|lit|leds?|neon)\b/i;
const LIGHT_NAME = /\b(leds?|neon)\b/i;
const CLEAR = /\b(clear|transparent|see-through|glass|glazing|polycarbonate|acrylic|perspex)\b/i;
const METAL = /\b(metal\w*|gold|golden|gilt|brass|bronze|copper|chrome|silver|alumini?um|steel|anodi[sz]ed)\b/i;
const MATTE = /\bmatt?e?\b/i;

export function surfaceOf({ surface, name, finish, opacity }) {
  if (SURFACES.includes(surface)) return surface;
  const f = finish || "";
  if (LIGHT_FINISH.test(f) || LIGHT_NAME.test(name || "")) return "light";
  if (CLEAR.test(f) || (typeof opacity === "number" && opacity < 1)) return "clear";
  if (METAL.test(f)) return "metal";
  if (MATTE.test(f)) return "matte";
  return "gloss";            // the render engine's own satin lacquer
}
