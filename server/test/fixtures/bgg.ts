// Hand-written XML in the shape of BoardGameGeek XML API2 responses.

const poll = (counts: [number | string, number, number, number][]) =>
  `<poll name="suggested_numplayers" title="User Suggested Number of Players" totalvotes="900">
${counts
  .map(
    ([n, best, rec, not]) => `      <results numplayers="${n}">
        <result value="Best" numvotes="${best}" />
        <result value="Recommended" numvotes="${rec}" />
        <result value="Not Recommended" numvotes="${not}" />
      </results>`,
  )
  .join('\n')}
    </poll>`;

export const CASCADIA_THING = `<?xml version="1.0" encoding="utf-8"?>
<items termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">
  <item type="boardgame" id="295947">
    <thumbnail>https://cf.geekdo-images.com/MjeJZfulbsM4Dhp0LhAVQg__thumb/img/abc=/fit-in/200x150/pic5089893.jpg</thumbnail>
    <image>https://cf.geekdo-images.com/MjeJZfulbsM4Dhp0LhAVQg__original/img/def=/0x0/pic5089893.jpg</image>
    <name type="primary" sortindex="1" value="Cascadia" />
    <name type="alternate" sortindex="1" value="Cascadia: Sinfonie der Natur" />
    <description>Cascadia is a puzzly tile-laying &amp; token-drafting game.&#10;&#10;Build the best habitat corridors.</description>
    <yearpublished value="2021" />
    <minplayers value="1" />
    <maxplayers value="4" />
    ${poll([
      [1, 20, 300, 400],
      [2, 400, 250, 20],
      [3, 380, 280, 30],
      [4, 100, 150, 300],
      ['4+', 5, 10, 500],
    ])}
    <playingtime value="45" />
    <minplaytime value="30" />
    <maxplaytime value="45" />
    <link type="boardgamecategory" id="1009" value="Abstract Strategy" />
    <link type="boardgameexpansion" id="314343" value="Cascadia: Landmarks" />
    <link type="boardgameexpansion" id="372582" value="Cascadia: Rolling Hills" />
    <statistics page="1">
      <ratings>
        <usersrated value="60000" />
        <average value="7.9" />
        <bayesaverage value="7.7" />
        <averageweight value="1.85" />
      </ratings>
    </statistics>
  </item>
</items>`;

export const LANDMARKS_THING = `<?xml version="1.0" encoding="utf-8"?>
<items termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">
  <item type="boardgameexpansion" id="314343">
    <thumbnail>https://cf.geekdo-images.com/landmarks__thumb/img/x=/fit-in/200x150/pic6000001.jpg</thumbnail>
    <image>https://cf.geekdo-images.com/landmarks__original/img/y=/0x0/pic6000001.jpg</image>
    <name type="primary" sortindex="1" value="Cascadia: Landmarks" />
    <description>Adds landmark tiles to Cascadia.</description>
    <yearpublished value="2022" />
    <minplayers value="1" />
    <maxplayers value="4" />
    <playingtime value="45" />
    <minplaytime value="30" />
    <maxplaytime value="45" />
    <link type="boardgameexpansion" id="295947" value="Cascadia" inbound="true" />
    <link type="boardgameexpansion" id="999001" value="Cascadia Junior" inbound="true" />
    <statistics page="1">
      <ratings>
        <usersrated value="9000" />
        <average value="8.1" />
        <averageweight value="1.9" />
      </ratings>
    </statistics>
  </item>
</items>`;

export const SPARSE_THING = `<?xml version="1.0" encoding="utf-8"?>
<items termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">
  <item type="boardgame" id="123">
    <name type="primary" sortindex="1" value="Mystery Box" />
    <description></description>
    <minplayers value="0" />
    <maxplayers value="0" />
    <poll name="suggested_numplayers" title="User Suggested Number of Players" totalvotes="0" />
    <playingtime value="0" />
    <minplaytime value="0" />
    <maxplaytime value="0" />
    <statistics page="1">
      <ratings>
        <usersrated value="0" />
        <average value="0" />
        <averageweight value="0" />
      </ratings>
    </statistics>
  </item>
</items>`;

export const SEARCH = `<?xml version="1.0" encoding="utf-8"?>
<items total="4" termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">
  <item type="boardgame" id="295947">
    <name type="primary" value="Cascadia" />
    <yearpublished value="2021" />
  </item>
  <item type="boardgameexpansion" id="314343">
    <name type="primary" value="Cascadia: Landmarks" />
    <yearpublished value="2022" />
  </item>
  <item type="boardgameexpansion" id="295947">
    <name type="primary" value="Cascadia" />
    <yearpublished value="2021" />
  </item>
  <item type="boardgame" id="400001">
    <name type="primary" value="Cascadia Fan Game" />
  </item>
</items>`;

export const EMPTY_ITEMS = `<?xml version="1.0" encoding="utf-8"?>
<items total="0" termsofuse="https://boardgamegeek.com/xmlapi/termsofuse"></items>`;

export const thingItem = (id: number, type: string, name: string, usersRated: number) => `  <item type="${type}" id="${id}">
    <name type="primary" sortindex="1" value="${name}" />
    <description>${name}</description>
    <minplayers value="2" />
    <maxplayers value="4" />
    <statistics page="1"><ratings><usersrated value="${usersRated}" /><average value="7" /><averageweight value="2" /></ratings></statistics>
  </item>`;

/** Wraps items in a `thing` response. */
export const thingsXml = (...items: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<items termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">\n${items.join('\n')}\n</items>`;

// Search "azul": a popular partial match listed before an obscure exact match, plus two expansions.
export const AZUL_SEARCH = `<?xml version="1.0" encoding="utf-8"?>
<items total="5" termsofuse="https://boardgamegeek.com/xmlapi/termsofuse">
  <item type="boardgame" id="600001"><name type="primary" value="Azul: Summer Pavilion" /></item>
  <item type="boardgameexpansion" id="600003"><name type="primary" value="Azul: Crystal Mosaic" /></item>
  <item type="boardgame" id="600002"><name type="primary" value="Azul" /></item>
  <item type="boardgameexpansion" id="600004"><name type="primary" value="Azul: Obscure Add-on" /></item>
  <item type="boardgame" id="600005"><name type="primary" value="The Azul Affair" /></item>
</items>`;

export const azulThing = (ids: number[]) =>
  thingsXml(
    ...ids.flatMap((id) => {
      const rows: Record<number, [string, string, number]> = {
        600001: ['boardgame', 'Azul: Summer Pavilion', 40000],
        600002: ['boardgame', 'Azul', 100],
        600003: ['boardgameexpansion', 'Azul: Crystal Mosaic', 500],
        600004: ['boardgameexpansion', 'Azul: Obscure Add-on', 5],
        600005: ['boardgame', 'The Azul Affair', 3000],
      };
      const row = rows[id];
      return row ? [thingItem(id, row[0], row[1], row[2])] : [];
    }),
  );
