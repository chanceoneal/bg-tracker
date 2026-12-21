import { Component, Injector, computed, inject, input, runInInjectionContext, signal, untracked } from '@angular/core';

import { PhotoThumbComponent } from '../../photos/photo-thumb';
import { PhotosService } from '../../photos/photos.service';
import { ui } from '../ui';

/** A play's board photos: take one with the camera, pick from the library, or remove. */
@Component({
  selector: 'app-photos-editor',
  imports: [PhotoThumbComponent],
  template: `
    <div class="grid grid-cols-3 gap-2 nav:grid-cols-4">
      @for (photo of photos(); track photo.id; let i = $index) {
        <div class="relative aspect-square">
          <app-photo-thumb class="size-full" [photo]="photo" [label]="'Board photo ' + (i + 1)" />
          <button type="button" class="absolute top-1 right-1 grid size-9 cursor-pointer place-items-center rounded-full bg-black/60 text-white"
            [attr.aria-label]="'Remove board photo ' + (i + 1)" (click)="remove(photo.id)">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
      }
      <label class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-[13px] font-semibold
                    border-gray-300 text-blue-600 dark:border-gray-600 dark:text-blue-400 focus-within:ring-2 focus-within:ring-blue-500">
        <i class="fa-solid fa-camera text-lg" aria-hidden="true"></i>
        {{ busy() ? 'Saving…' : 'Take photo' }}
        <input type="file" accept="image/*" capture="environment" class="sr-only" (change)="add($event)" [disabled]="busy()" />
      </label>
      <label class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-[13px] font-semibold
                    border-gray-300 text-blue-600 dark:border-gray-600 dark:text-blue-400 focus-within:ring-2 focus-within:ring-blue-500">
        <i class="fa-solid fa-image text-lg" aria-hidden="true"></i>
        Choose photo
        <input type="file" accept="image/*" multiple class="sr-only" (change)="add($event)" [disabled]="busy()" />
      </label>
    </div>
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class PhotosEditorComponent {
  private readonly service = inject(PhotosService);
  private readonly injector = inject(Injector);
  readonly playId = input.required<string>();
  protected readonly ui = ui;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly source = computed(() => {
    const id = this.playId();
    // A live query sets up an effect, which a computed may only do outside its own tracking.
    return untracked(() => runInInjectionContext(this.injector, () => this.service.photos(id)));
  });
  protected readonly photos = computed(() => this.source()());

  protected async add(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const files = [...(field.files ?? [])];
    field.value = '';
    if (files.length === 0) return;
    this.busy.set(true);
    this.error.set('');
    try {
      for (const file of files) await this.service.add(this.playId(), file);
    } catch (err) {
      this.error.set(err instanceof Error && err.message.includes('photo') ? err.message : 'The photo couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(id: string): Promise<void> {
    if (!confirm('Remove this photo?')) return;
    try {
      await this.service.remove(id);
    } catch {
      this.error.set('The photo couldn’t be removed. Try again.');
    }
  }
}
