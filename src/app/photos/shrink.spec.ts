import { shrink } from './shrink';

describe('shrink', () => {
  let drawn: number[][];
  let toBlobArgs: unknown[];

  beforeEach(() => {
    drawn = [];
    toBlobArgs = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return { drawImage: (_b: unknown, x: number, y: number, w: number, h: number) => drawn.push([x, y, w, h]) } as never;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, ...args) {
      toBlobArgs = args;
      cb(new Blob(['jpeg'], { type: 'image/jpeg' }));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function bitmap(width: number, height: number) {
    const close = vi.fn();
    const create = vi.fn().mockResolvedValue({ width, height, close });
    vi.stubGlobal('createImageBitmap', create);
    return { create, close };
  }

  it('shrinks the long edge to 2000 px as JPEG, upright', async () => {
    const { create, close } = bitmap(4000, 3000);
    const result = await shrink(new Blob(['raw']));
    expect(create).toHaveBeenCalledWith(expect.any(Blob), { imageOrientation: 'from-image' });
    expect(result).toMatchObject({ width: 2000, height: 1500 });
    expect(result.blob.type).toBe('image/jpeg');
    expect(drawn).toEqual([[0, 0, 2000, 1500]]);
    expect(toBlobArgs).toEqual(['image/jpeg', 0.8]);
    expect(close).toHaveBeenCalled();
  });

  it('shrinks a portrait photo by its height', async () => {
    bitmap(3000, 4000);
    expect(await shrink(new Blob(['raw']))).toMatchObject({ width: 1500, height: 2000 });
  });

  it("doesn't enlarge a small photo", async () => {
    bitmap(800, 600);
    expect(await shrink(new Blob(['raw']))).toMatchObject({ width: 800, height: 600 });
  });
});
