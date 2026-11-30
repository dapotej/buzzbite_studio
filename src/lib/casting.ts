import "server-only";

// Image models fall back to the same "default" face when a prompt only says "a woman" or "a
// business owner", so photos for different brands end up with near-identical people. When a photo
// prompt has people in it and doesn't already describe them, this adds a specific, varied cast,
// suited to where the brand's audience is.

const PEOPLE = /\b(wom[ae]n|m[ae]n|person|people|girl|boy|lady|ladies|guy|owner|founder|customer|client|team|staff|chef|baker|barista|worker|entrepreneur|couple|family|friends|crowd|student|mother|mum|mom|father|dad|someone|creator|influencer|employee|colleague|shopper|host|presenter|stylist|driver|nurse|doctor|teacher|traveller|traveler|diaspora)\b/i;
const ALREADY_CAST = /\b(\d{2}s|aged|year-old|years old|elderly|teen(age)?|toddler|grey-haired|gray-haired|freckle|beard|braids|locs|afro|hijab)\b/i;
const GROUP = /\b(people|team|staff|crowd|friends|family|couple|colleagues|customers|guests|diaspora|group)\b/i;

const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];

type Market = "west-africa" | "uk" | "north-america" | "global";
function marketOf(tz: string): Market {
  if (/^Africa\/(Lagos|Accra|Abidjan|Dakar|Porto-Novo|Lome|Freetown)/.test(tz)) return "west-africa";
  if (/^Europe\/(London|Dublin)/.test(tz)) return "uk";
  if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Toronto|Vancouver|Phoenix)/.test(tz)) return "north-america";
  return "global";
}

const BACKGROUND: Record<Market, readonly string[]> = {
  "west-africa": ["Nigerian", "Nigerian", "Nigerian", "Ghanaian", "Nigerian of Yoruba heritage", "Nigerian of Igbo heritage", "Nigerian of Hausa heritage"],
  uk: ["Black British", "white British", "British Indian", "British Pakistani", "Nigerian-British", "mixed-race British", "Chinese-British", "Irish", "Polish-British"],
  "north-america": ["African American", "white American", "Latina/Latino", "Korean American", "Indian American", "mixed-race", "Mexican American", "Filipino American"],
  global: ["West African", "South Asian", "East Asian", "Latin American", "Middle Eastern", "Northern European", "Southern European", "mixed-race"],
};
const AGES = ["early 20s", "mid 20s", "late 20s", "early 30s", "mid 30s", "late 30s", "early 40s", "mid 40s", "50s", "early 60s"] as const;
const HAIR = {
  woman: {
    textured: ["a short natural afro", "long box braids", "shoulder-length locs", "cornrows", "a curly twist-out", "a colourful headwrap", "a high puff", "a short tapered cut", "knotless braids in a bun", "a sleek pressed bob"],
    other: ["a messy bun", "a sleek bob", "long wavy hair", "a curly mop", "a long ponytail", "a pixie cut", "shoulder-length straight hair", "a hijab", "a short shag cut", "greying curls"],
  },
  man: {
    textured: ["a neat low fade", "short twists", "a close-cropped shave", "short locs", "a high-top fade", "a clean bald head", "short waves", "cornrows"],
    other: ["short cropped hair", "a buzz cut", "a curly mop", "greying temples", "a swept-back undercut", "a shaved head", "messy medium-length hair", "a receding hairline"],
  },
} as const;
const BUILD = ["slim", "average build", "broad-shouldered", "tall and lanky", "short and sturdy", "athletic", "fuller figure", "stocky"] as const;
const DETAIL = {
  woman: ["wire-rimmed glasses", "a few freckles", "deep laugh lines", "dimples when smiling", "a small gap between the front teeth", "a nose stud", "bold earrings", "thick eyebrows", "a wide, crooked grin", "round tortoiseshell glasses", "a beauty spot on the cheek"],
  man: ["wire-rimmed glasses", "a neat beard", "a light stubble", "a thick moustache", "deep laugh lines", "dimples when smiling", "a small gap between the front teeth", "thick eyebrows", "a wide, crooked grin", "round tortoiseshell glasses", "a salt-and-pepper beard"],
} as const;

function onePerson(market: Market, gender: "woman" | "man"): string {
  const bg = pick(BACKGROUND[market]);
  const textured = /African|Black|Nigerian|Ghanaian|mixed/.test(bg) || market === "west-africa";
  return `a ${gender} in their ${pick(AGES)} (${bg}), ${pick(BUILD)}, with ${pick(HAIR[gender][textured ? "textured" : "other"])} and ${pick(DETAIL[gender])}`;
}

/**
 * Casting notes to add to a photo prompt, or "" when there are no people or they're already
 * described. A fresh cast every time, so photos across posts and brands don't share a face.
 */
export function castingFor(prompt: string, tz: string): string {
  if (!PEOPLE.test(prompt) || ALREADY_CAST.test(prompt)) return "";
  const market = marketOf(tz);
  const says = (re: RegExp) => re.test(prompt);
  const gender = says(/\b(wom[ae]n|girl|lady|ladies|mother|mum|mom|she|her)\b/i) && !says(/\b(m[ae]n|guy|father|dad|he|his)\b/i) ? "woman"
    : says(/\b(m[ae]n|guy|father|dad|he|his)\b/i) && !says(/\b(wom[ae]n|girl|lady|she|her)\b/i) ? "man"
    : pick(["woman", "man"] as const);
  if (GROUP.test(prompt)) {
    return ` Casting: real, varied people, not models: the main person is ${onePerson(market, gender)}; the others differ clearly in age, face shape, skin tone, hair and build. No two faces alike. Natural skin texture, unretouched, candid.`;
  }
  return ` Casting: the person is ${onePerson(market, gender)}. A real, distinctive face, not a stock model or a generic AI face. Natural skin texture, unretouched, candid expression.`;
}
