const unknownSpace='Browser space could not be estimated. For large runs, consider the local CLI.'

async function storageAdvice() {
  try {
    // Only check page capabilities here. Leave file access and the worker-only
    // sync handle check to the existing export path once sizes are known.
    const storage=navigator.storage
    if (!globalThis.isSecureContext || typeof storage?.getDirectory!=='function')
      return 'Private browser storage is unavailable. For large runs, use the local CLI.'
    if (typeof storage.estimate!=='function') return unknownSpace
    const {quota,usage}=await storage.estimate()
    if (typeof quota!=='number' || typeof usage!=='number' ||
        !Number.isFinite(quota) || !Number.isFinite(usage) || quota<0 || usage<0) return unknownSpace
    // A large run used 2.42 GB of temporary space. Quota is only an estimate.
    return quota-usage<3*1024**3
      ? 'The browser estimates less than 3 GiB free for this site. Large runs may need more space. Consider the local CLI.'
      : ''
  } catch {
    return unknownSpace
  }
}

export function showStorageAdvice(note:Pick<HTMLElement,'hidden'|'textContent'>) {
  let active=true
  function display(message:string) {
    if (!active) return
    clearTimeout(timer)
    note.textContent=message
    note.hidden=!message
  }
  const timer=setTimeout(()=>display(unknownSpace),2000)
  void storageAdvice().then(display)
  return ()=>{
    active=false
    clearTimeout(timer)
    note.hidden=true
    note.textContent=''
  }
}
