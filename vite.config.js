import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import os from 'os';
import path from 'path';

// The picture is drawn by the same code as the trophy cabinet's studio render, imported from where it lives (not copied):
//   @trophy              the trophy cabinet program's src/ (its Studio.jsx: the studio lighting rig round the engine)
//   @configurator/viewer studio-systems' render engine (BuildPlan -> three.js), as the trophy cabinet imports it
// TROPHY_CABINET_DIR / STUDIO_SYSTEMS_DIR override where those repos are.
// three, react and the r3f packages are pinned to this project's copies - two copies in one page do not mix.
// A copy of this project handed to someone else carries the files it borrows in ./vendor (see vendor/README.md), and uses
// those. On Tom's Mac there is no vendor folder, and the two projects are read from where they live.
const HOME = os.homedir(), VENDOR = path.join(process.cwd(), 'vendor');
const from = (env, vendored, home) => process.env[env] || (fs.existsSync(path.join(VENDOR, vendored)) ? path.join(VENDOR, vendored) : home);
const TROPHY = from('TROPHY_CABINET_DIR', 'trophy-cabinet', path.join(HOME, 'github', 'vivid', 'paddy-power', 'trophy-cabinet'));
const STUDIO = from('STUDIO_SYSTEMS_DIR', 'studio-systems', path.join(HOME, 'github', 'studio-systems'));

// The 3D print view's "Save to cad/parts.json": only while the viewer runs on this Mac (npm run dev), never on the built site.
// It takes the printed parts' design and writes it over cad/parts.json, keeping the file's "about".
const PARTS = path.join(process.cwd(), 'cad', 'parts.json'), ONE_STRIP = path.join(process.cwd(), 'cad', 'versions', 'one-strip', 'parts.json');
const saveParts = {
  name: 'orbit-save-parts',
  configureServer(server) {
    server.middlewares.use('/__orbit/parts', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; res.end('POST only'); return; }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        try {
          const file = new URL(req.url, 'http://x').searchParams.get('version') === 'one' ? ONE_STRIP : PARTS;      // the one-strip version, or the current one
          const d = JSON.parse(body), about = JSON.parse(fs.readFileSync(file, 'utf8')).about;
          const keys = ['lights', 'motor', 'board', 'disc', 'sleeve', 'ledMount'];
          for (const key of keys) if (!d[key] || typeof d[key] !== 'object') throw new Error(`no ${key}`);
          fs.writeFileSync(file, JSON.stringify({ about, ...Object.fromEntries(keys.map((key) => [key, d[key]])) }, null, 2) + '\n');
          res.end('saved');
        } catch (e) { res.statusCode = 400; res.end(String(e.message || e)); }
      });
    });
  },
};

export default defineConfig({
  plugins: [react(), saveParts],
  resolve: {
    alias: {
      '@trophy': path.join(TROPHY, 'src'),
      '@configurator/viewer': path.join(STUDIO, 'packages', 'viewer', 'src', 'index.ts'),
      '@configurator/core': path.join(STUDIO, 'packages', 'configurator-core', 'src'),
    },
    dedupe: ['three', 'three-bvh-csg', 'three-mesh-bvh', 'react', 'react-dom', '@react-three/fiber', '@react-three/drei', '@react-three/postprocessing', 'postprocessing'],
  },
  optimizeDeps: { include: ['three-bvh-csg'] },
  server: { fs: { allow: [process.cwd(), TROPHY, STUDIO] } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 4000 },
});
