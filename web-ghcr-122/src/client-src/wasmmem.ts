// Lấy bộ nhớ WebAssembly thật của engine.
//
// Engine xash3d-fwgs 1.0.0 đưa ra em.HEAPU8 / HEAP32 là bản chụp lúc khởi động. Khi bộ nhớ tăng
// (client này nạp thêm gói HD, model, nên dùng nhiều bộ nhớ hơn bản gốc), bản chụp đó bị "detached"
// (dài 0) và Net.sendto báo lỗi "Cannot perform Construct on a detached ArrayBuffer": client kết
// nối được nhưng không gửi được gói tin, kẹt ở màn hình tải.
// Cách sửa: bắt WebAssembly.Memory của module chính khi nó được tạo, rồi luôn đọc buffer hiện tại.

let memory: WebAssembly.Memory | null = null;
// Bảng hàm dùng chung của engine + thư viện (con trỏ hàm C = chỉ số trong bảng). radio.ts dùng để
// bọc hàm nhận tin SendAudio của client CS.
let table: WebAssembly.Table | null = null;

function fromImports(imports?: WebAssembly.Imports) {
  // Với thư viện động, Emscripten tạo Memory trong JS rồi truyền vào qua imports.env.memory.
  const env = imports?.env as Record<string, unknown> | undefined;
  const mem = env?.memory;
  if (!memory && mem instanceof WebAssembly.Memory) memory = mem;
  const tbl = env?.__indirect_function_table;
  if (!table && tbl instanceof WebAssembly.Table) table = tbl;
}

function capture(result: WebAssembly.WebAssemblyInstantiatedSource | WebAssembly.Instance) {
  const instance = 'instance' in result ? result.instance : result;
  const mem = instance.exports.memory;
  // Module chính (xash.wasm) xuất memory; thư viện phụ (menu, client, renderer) chỉ nhập vào.
  if (!memory && mem instanceof WebAssembly.Memory) memory = mem;
  const tbl = instance.exports.__indirect_function_table;
  if (!table && tbl instanceof WebAssembly.Table) table = tbl;
  return result;
}

/** Gọi 1 lần trước khi tạo engine. */
export function installMemoryCapture() {
  const inst = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = ((source: BufferSource | WebAssembly.Module, imports?: WebAssembly.Imports) =>
    (fromImports(imports), inst(source as BufferSource, imports).then(capture))) as typeof WebAssembly.instantiate;
  if (WebAssembly.instantiateStreaming) {
    const stream = WebAssembly.instantiateStreaming.bind(WebAssembly);
    WebAssembly.instantiateStreaming = ((source: Response | PromiseLike<Response>, imports?: WebAssembly.Imports) =>
      (fromImports(imports), stream(source, imports).then(capture))) as typeof WebAssembly.instantiateStreaming;
  }
}

/** Uint8Array trên bộ nhớ hiện tại của engine (luôn mới, kể cả sau khi bộ nhớ tăng). */
export function heapU8(fallback?: Uint8Array): Uint8Array {
  if (memory) return new Uint8Array(memory.buffer);
  if (fallback && fallback.length) return fallback;
  throw new Error('wasm memory chưa sẵn sàng');
}

/** Bảng hàm của engine (null nếu chưa bắt được). */
export const funcTable = () => table;
