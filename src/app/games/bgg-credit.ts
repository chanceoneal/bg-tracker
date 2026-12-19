import { Component } from '@angular/core';

/** The credit BoardGameGeek asks for wherever its data is shown. */
@Component({
  selector: 'app-bgg-credit',
  host: { class: 'block text-center' },
  template: `
    <a
      href="https://boardgamegeek.com"
      target="_blank"
      rel="noopener"
      class="inline-flex min-h-11 items-center gap-1 px-3 text-xs text-gray-500 dark:text-gray-400"
      >Powered by <b class="tracking-wide text-orange-700 dark:text-orange-500">BGG</b></a
    >
  `,
})
export class BggCreditComponent {}
