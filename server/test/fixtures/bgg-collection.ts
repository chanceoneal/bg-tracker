// Hand-written XML in the shape of BoardGameGeek's collection answers with `brief=1`, as confirmed on 2026-12-20.
// Made-up collections: no real user's data.

type Status = Partial<Record<'own' | 'prevowned' | 'wanttoplay' | 'wanttobuy' | 'wishlist', boolean>> & {
  wishlistpriority?: number;
};

const flag = (value: boolean | undefined) => (value ? '1' : '0');

let nextCollId = 100000001;

/** One `<item>`, as BGG sends one per copy. */
export function collectionItem(id: number, subtype: 'boardgame' | 'boardgameexpansion', name: string, status: Status): string {
  const priority = status.wishlist && status.wishlistpriority ? ` wishlistpriority="${status.wishlistpriority}"` : '';
  return `		<item objecttype="thing" objectid="${id}" subtype="${subtype}" collid="${nextCollId++}">
	<name sortindex="1">${name}</name>
					<status own="${flag(status.own)}" prevowned="${flag(status.prevowned)}" fortrade="0" want="0" wanttoplay="${flag(status.wanttoplay)}" wanttobuy="${flag(status.wanttobuy)}" wishlist="${flag(status.wishlist)}" ${priority} preordered="0" lastmodified="2026-12-01 12:00:00" />
								</item>`;
}

export function collectionXml(...items: string[]): string {
  return `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<items totalitems="${items.length}" termsofuse="https://boardgamegeek.com/xmlapi/termsofuse" pubdate="Tue, 01 Dec 2026 12:00:00 +0000">
${items.join('\n')}

</items>`;
}

const base = (id: number, name: string, status: Status) => collectionItem(id, 'boardgame', name, status);

/** Base games (`excludesubtype=boardgameexpansion`). */
export const COLLECTION_BASE = collectionXml(
  base(295947, 'Cascadia', { own: true, wanttoplay: true }),
  base(237182, 'Root', { wanttobuy: true }),
  base(421, '1830', { own: true }),
  base(900007, '007', { own: true }),
  base(900005, 'Never Buy This', { wishlist: true, wishlistpriority: 5 }),
  base(900003, 'Maybe Someday', { wishlist: true, wishlistpriority: 3 }),
  base(900010, 'Sold Last Year', { prevowned: true }),
  base(900011, 'Second Copy Wanted', { own: true, wishlist: true, wishlistpriority: 2 }),
  base(230802, 'Azul', { own: true }),
  base(230802, 'Azul', { wanttoplay: true }),
);

/** Expansions (`subtype=boardgameexpansion`). */
export const COLLECTION_EXPANSIONS = collectionXml(
  collectionItem(314343, 'boardgameexpansion', 'Cascadia: Landmarks', { own: true }),
);

export const COLLECTION_EMPTY = collectionXml();

export const COLLECTION_UNKNOWN_USER = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>
<errors>
	<error>
		<message>Invalid username specified</message>
	</error>
</errors>`;
