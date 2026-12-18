import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'

// A second, isolated HTML entry point. Never load recorded points in the live scan worker.
export default defineConfig({
  base:'./',
  worker:{format:'es'},
  build:{
    target:'es2022',
    copyPublicDir:false,
    emptyOutDir:false,
    assetsDir:'replay-assets',
    rollupOptions:{input:'replay.html'}
  },
  plugins:[{
    name:'review-documents',
    generateBundle(){
      for (const [fileName,path] of [
        ['Hangar-Scan-BOM.pdf','docs/hardware/paired/Hangar-Scan-BOM.pdf'],
        ['sensor-config.json','sensor-config.json']
      ]) this.emitFile({type:'asset',fileName,source:readFileSync(path)})
    }
  }]
})
