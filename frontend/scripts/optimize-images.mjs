import sharp from 'sharp';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const names = ['serein-courtyard', 'serein-room', 'serein-deluxe', 'serein-suite'];
const widths = [480, 960, 1536];
const directory = new URL('../public/images/', import.meta.url);

// Keep the original PNGs for regeneration. Increment the URL revision when replacing derivatives.
for (const name of names) {
    const source = fileURLToPath(new URL(`${name}.png`, directory));
    const original = await stat(source);
    for (const width of widths) {
        const filename = `${name}-${width}.v1.webp`;
        const result = await sharp(source)
            .resize({ width, withoutEnlargement: true })
            .webp({ quality: 82, effort: 6 })
            .toFile(fileURLToPath(new URL(filename, directory)));
        console.log(
            `${filename}: ${result.width}x${result.height}, ${result.size} bytes (${(100 * (1 - result.size / original.size)).toFixed(1)}% smaller than original)`,
        );
    }
}
