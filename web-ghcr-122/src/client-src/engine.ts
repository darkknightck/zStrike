import filesystemURL from 'xash3d-fwgs/filesystem_stdio.wasm?url';
import xashURL from 'xash3d-fwgs/xash.wasm?url';
import gles3URL from 'xash3d-fwgs/libref_gles3compat.wasm?url';
// Thư viện CS (client/server) lấy từ image ghcr balintsoos, vì cs16-client đã bị gỡ khỏi npm.
import clientURL from '../cs/client_emscripten_wasm32.wasm?url';
// Menu CS (giao diện menu Esc) của image, khác menu Half-Life trong gói npm.
import menuURL from '../cs/menu_emscripten_wasm32.wasm?url';
import serverURL from '../cs/cs_emscripten_wasm32.so?url';
import { Xash3DWebRTC } from './webrtc';
import { updateStatus } from './desktop';
import { installMemoryCapture } from './wasmmem';

// Engine xash3d-fwgs 1.0.0: đúng bản engine của server trong image balintsoos.
// Bản 1.2.2 (renderer webgl2) làm server crash "double free or corruption" mỗi khi người chơi
// vào game lúc server đã có bot (3/3 lần thử; bản 1.0.0: 0/3), nên quay về 1.0.0.

// Cho phần khác đọc log console của engine (dòng kill, viewpos của minimap, tên người chơi).
const printListeners = new Set<(line: string) => void>();
export function onEnginePrint(fn: (line: string) => void) {
  printListeners.add(fn);
  return () => printListeners.delete(fn);
}
const emit = (line: string) => printListeners.forEach((fn) => fn(line));

export function createEngine(): Xash3DWebRTC {
  updateStatus('Initializing game engine...');
  installMemoryCapture();
  return new Xash3DWebRTC({
    canvas: document.getElementById('canvas') as HTMLCanvasElement,
    libraries: {
      filesystem: filesystemURL,
      xash: xashURL,
      menu: menuURL,
      server: serverURL,
      client: clientURL,
      render: {
        gles3compat: gles3URL,
      },
    },
    filesMap: {
      'dlls/cs_emscripten_wasm32.so': serverURL,
      '/rwdir/filesystem_stdio.so': filesystemURL,
    },
    module: {
      arguments: ['-windowed', '-game', 'cstrike'],
      print: (l: string) => {
        // Dòng `viewpos` (minimap hỏi 10 lần/giây): không ghi ra console trình duyệt cho đỡ rối.
        if (!/\] (org|ang) \(/.test(l)) console.log(l);
        emit(l);
      },
      printErr: (l: string) => console.warn(l),
    },
  });
}
