// Keep the original VZ600i demo and worker as an independent route.
async function load() {
  const query=new URLSearchParams(location.search)
  if (query.get('legacy')==='1' && !['stack','mode','optics','overlap','width'].some(k=>query.has(k))) {
    const {default:legacy}=await import('./legacy.html?raw')
    document.body.innerHTML=legacy
    await import('./main')
  } else {
    try {
      await import('./hybrid')
    } catch (error) {
      if (!(error instanceof Error) || !/^(Unreleased engine stack|Select only one scanner stack|Invalid scan mode)/.test(error.message)) throw error
      document.getElementById('phase')!.textContent='Stopped'
      document.getElementById('hint')!.textContent='Choose one stack and mode. Overlap requires roof4-rovers2. Reload to retry.'
    }
  }
}
void load()
