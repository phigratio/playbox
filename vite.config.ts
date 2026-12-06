import { defineConfig } from "vite";
import { wasp } from "wasp/client/vite";

// Wasp 0.21+: the Vite config is project-owned. wasp() must stay the first plugin.
export default defineConfig({
  plugins: [wasp()],
  server: { open: false },
});
