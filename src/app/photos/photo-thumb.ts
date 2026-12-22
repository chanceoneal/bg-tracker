import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';

import { SharedPhoto } from '../plays/play.types';
import { PhotosService } from './photos.service';

type View = { state: 'loading' } | { state: 'ready'; url: string } | { state: 'waiting' } | { state: 'failed' };

/** A photo's thumbnail, which opens full screen. Shows a note while the image is still on another device. */
@Component({
  selector: 'app-photo-thumb',
  template: `
    @let v = view();
    @if (v.state === 'ready') {
      <button type="button" (click)="open.set(true)" [attr.aria-label]="label()"
        class="block size-full overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500">
        <img [src]="v.url" alt="" class="size-full object-cover" />
      </button>
      @if (open()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4" role="dialog" aria-modal="true"
          [attr.aria-label]="label()" (click)="open.set(false)" (keydown.escape)="open.set(false)">
          <img [src]="v.url" alt="" class="max-h-full max-w-full object-contain" />
          <button type="button" class="absolute top-3 right-3 size-11 rounded-full bg-white/15 text-white" aria-label="Close photo"
            (click)="open.set(false)" autofocus>
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
      }
    } @else {
      <div class="flex size-full items-center justify-center rounded-lg bg-gray-100 p-2 text-center text-xs text-gray-500 dark:bg-gray-800 dark:text-gray-400">
        @switch (v.state) {
          @case ('waiting') { Uploading from another device }
          @case ('failed') { Couldn’t load this photo }
          @default { <span class="sr-only">Loading photo</span> }
        }
      </div>
    }
  `,
  host: { class: 'block' },
})
export class PhotoThumbComponent {
  private readonly photos = inject(PhotosService);
  readonly photo = input.required<SharedPhoto>();
  readonly label = input('Board photo');
  protected readonly view = signal<View>({ state: 'loading' });
  protected readonly open = signal(false);
  private url: string | null = null;
  private shownId: string | null = null;

  constructor() {
    effect(() => {
      const photo = this.photo();
      // Re-runs when `uploaded` arrives from another device.
      photo.uploaded;
      untracked(() => {
        if (photo.id !== this.shownId) {
          this.release();
          this.shownId = photo.id;
          this.view.set({ state: 'loading' });
        }
        void this.load(photo);
      });
    });
    inject(DestroyRef).onDestroy(() => this.release());
  }

  private async load(photo: SharedPhoto): Promise<void> {
    if (this.view().state === 'ready') return;
    try {
      const blob = await this.photos.image(photo);
      if (this.photo().id !== photo.id) return;
      if (!blob) {
        this.view.set({ state: 'waiting' });
        return;
      }
      this.release();
      this.url = URL.createObjectURL(blob);
      this.view.set({ state: 'ready', url: this.url });
    } catch {
      if (this.photo().id === photo.id) this.view.set({ state: 'failed' });
    }
  }

  private release(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }
}
