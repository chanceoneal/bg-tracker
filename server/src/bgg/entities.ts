import { ALL_ENTITIES, COMMON_HTML, EntityDecoder, LATIN_ACCENTS } from '@nodable/entities';

/** The HTML 4 entities that the package's tables lack. */
const MISSING = {
  sbquo: '\u201a', dagger: '\u2020', Dagger: '\u2021', permil: '\u2030', lsaquo: '\u2039', rsaquo: '\u203a',
  oline: '\u203e', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d',
  lrm: '\u200e', rlm: '\u200f', spades: '\u2660', clubs: '\u2663', hearts: '\u2665', diams: '\u2666',
  weierp: '\u2118', image: '\u2111', real: '\u211c', sub: '\u2282', sup: '\u2283', nsub: '\u2284',
  sube: '\u2286', supe: '\u2287', perp: '\u22a5', lceil: '\u2308', rceil: '\u2309', lfloor: '\u230a',
  rfloor: '\u230b', lang: '\u2329', rang: '\u232a',
};

/** Decodes numeric and named HTML entities, once. Unknown ones stay as they are. */
export function htmlDecoder(): EntityDecoder {
  return new EntityDecoder({
    // LATIN_ACCENTS again, because in ALL_ENTITIES a math symbol replaces its `ocirc` (ô).
    namedEntities: { ...ALL_ENTITIES, ...COMMON_HTML, ...LATIN_ACCENTS, ...MISSING },
  });
}
