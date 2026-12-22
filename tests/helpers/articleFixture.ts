// Deterministic, topic-specific article text for tests. Different seeds share almost no 5-word phrases, so "originality" checks can be tested honestly.
const VOCAB = 'harbour lantern copper meadow granite orchard velvet anchor ribbon timber saddle quarry mosaic thistle bellows cobble ferry glacier hammock kettle lagoon marble nectar oyster parchment quill rafter spindle trellis umbrella vessel willow yarrow zephyr bramble cinder dune ember fjord gable hollow ivory jasper knoll lichen mantle nutmeg opal pebble quartz russet sable tundra vapor wicker yonder zenith alder birch cedar dahlia elm fern ginger hazel iris juniper kelp laurel maple nettle olive poplar quince rowan sage tulip violet walnut yew abbey barn chapel dairy estate forge granary hamlet inn jetty keep lodge mill nave outpost parish quay refuge stable tavern vault wharf'.split(' ');
function rng(seed: string) { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return ((h >>> 0) % 100000) / 100000; }; }
const sentence = (r: () => number, n = 11) => Array.from({ length: n }, () => VOCAB[Math.floor(r() * VOCAB.length)]).join(' ');
const para = (r: () => number, k = 4) => '<p>' + Array.from({ length: k }, () => sentence(r) + '.').join(' ') + '</p>';

export function goodHtml(seed: string, keyword: string, extra = ''): string {
  const r = rng(seed);
  return `<p>${keyword} matters to every reader who is choosing carefully. ${sentence(r)}. ${sentence(r)}.</p>` + para(r) +
    `<h2>${sentence(r, 4)}</h2>` + para(r) + para(r) + `<h2>${sentence(r, 4)}</h2>` + para(r) + para(r) + `<h2>${sentence(r, 4)}</h2>` + para(r) + para(r) + extra +
    `<h2>Frequently asked questions</h2><h3>${sentence(r, 5)}?</h3><p>${sentence(r)}.</p><h3>${sentence(r, 5)}?</h3><p>${sentence(r)}.</p>`;
}
export const goodArticle = (seed: string, keyword: string, extra = '') => ({
  title: `${keyword}: a practical guide (${seed})`, excerpt: `What to know about ${keyword} before you decide.`, seoTitle: `${keyword}: a practical guide`.slice(0, 60),
  metaDescription: `A practical, plain-language guide to ${keyword} for people who want to decide with confidence and without the jargon.`, contentHtml: goodHtml(seed, keyword, extra),
  secondaryKeywords: ['guide'], categories: ['Guides'], tags: ['advice'], featuredImageAlt: `Illustration for ${keyword}`,
});
