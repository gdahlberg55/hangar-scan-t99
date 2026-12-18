// Incremental SHA-256 (FIPS 180-4 §6.2). Browser WebCrypto requires a single
// input allocation. Keep just the partial block and one message schedule.
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
])
function rotate(n: number, s: number) { return (n>>>s) | (n<<(32-s)) }

export class Sha256 {
  private state = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
    0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19])
  private words = new Uint32Array(64)
  private tail = new Uint8Array(64)
  private bytes = 0
  private compress(view: DataView, offset: number) {
    const w = this.words, h = this.state
    for (let i=0; i<16; i++) w[i] = view.getUint32(offset+4*i)
    for (let i=16; i<64; i++) {
      const a = w[i-15], b = w[i-2]
      w[i] = w[i-16]+(rotate(a,7)^rotate(a,18)^(a>>>3))+w[i-7]+(rotate(b,17)^rotate(b,19)^(b>>>10))
    }
    let [a,b,c,d,e,f,g,z] = h
    for (let i=0; i<64; i++) {
      const t = z+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+K[i]+w[i]
      const u = (rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c))
      z=g; g=f; f=e; e=(d+t)|0; d=c; c=b; b=a; a=(t+u)|0
    }
    h[0]+=a; h[1]+=b; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=z
  }
  update(data: Uint8Array) {
    if (this.bytes<0) throw new Error('SHA-256 already finalized')
    const used = this.bytes%64
    this.bytes += data.length
    let i = 0
    if (used) {
      i = Math.min(64-used,data.length)
      this.tail.set(data.subarray(0,i),used)
      if (used+i < 64) return this
      this.compress(new DataView(this.tail.buffer),0)
    }
    const view = new DataView(data.buffer,data.byteOffset,data.length)
    for (; i+64<=data.length; i+=64) this.compress(view,i)
    this.tail.set(data.subarray(i))
    return this
  }
  hex() {
    const padding = new Uint8Array(64-(this.bytes+8)%64+8)
    padding[0] = 128
    new DataView(padding.buffer).setBigUint64(padding.length-8,BigInt(this.bytes)*8n)
    this.update(padding)
    this.bytes = -1
    return Array.from(this.state,n=>n.toString(16).padStart(8,'0')).join('')
  }
}

export function sha256(...parts: Uint8Array[]) {
  const hash = new Sha256()
  for (const part of parts) hash.update(part)
  return hash.hex()
}
