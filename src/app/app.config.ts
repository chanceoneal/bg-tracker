import { ViewportScroller } from '@angular/common';
import { ApplicationConfig, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { TitleStrategy, provideRouter, withInMemoryScrolling } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideServiceWorker } from '@angular/service-worker';

import { DetailsLoader } from './collection/details-loader';
import { NightsService } from './nights/nights.service';
import { PhotoUploader } from './photos/photo-uploader';
import { PlaceholderPlays } from './plays/placeholder-plays';
import { authInterceptor } from './services/auth.interceptor';
import { AppUpdate } from './shell/app-update';
import { PageScroller } from './shell/page-scroller';
import { PageTitle } from './shell/page-title';
import { SyncEngine } from './sync/sync-engine';
import { SYNC_SCHEDULER } from './sync/sync-store';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })),
    { provide: ViewportScroller, useClass: PageScroller },
    { provide: TitleStrategy, useExisting: PageTitle },
    provideHttpClient(withInterceptors([authInterceptor])),
    { provide: SYNC_SCHEDULER, useExisting: SyncEngine },
    provideAppInitializer(() => {
      inject(SyncEngine).start();
      inject(DetailsLoader).start();
      inject(PlaceholderPlays).start();
      inject(PhotoUploader).start();
      inject(NightsService).start();
      inject(AppUpdate).start();
    }),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
