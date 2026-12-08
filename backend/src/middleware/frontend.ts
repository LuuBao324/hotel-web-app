import express, { type Express } from 'express';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';

export function mountFrontend(app: Express, directory: string): void {
    const index = join(directory, 'index.html');
    if (!existsSync(index)) throw new Error('Build the frontend before enabling SERVE_FRONTEND.');
    app.use(
        express.static(directory, {
            index: false,
            dotfiles: 'ignore',
            setHeaders(res, path) {
                const hashed = /[\\/]assets[\\/].*-[A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(path);
                res.setHeader(
                    'Cache-Control',
                    path.endsWith('.html')
                        ? 'no-cache'
                        : hashed
                          ? 'public, max-age=31536000, immutable'
                          : 'public, max-age=3600',
                );
            },
        }),
    );
    app.use((req, res, next) => {
        if (
            !['GET', 'HEAD'].includes(req.method) ||
            !req.accepts('html') ||
            extname(req.path) ||
            req.path.split('/').some((segment) => segment.startsWith('.'))
        ) {
            next();
            return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(index, (error) => {
            if (error) next(error);
        });
    });
}
