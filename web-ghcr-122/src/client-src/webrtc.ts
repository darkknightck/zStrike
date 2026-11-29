import { Net, type Packet, Xash3D, type Xash3DOptions } from 'xash3d-fwgs';
import { heapU8 } from './wasmmem';

export class Xash3DWebRTC extends Xash3D {
  private channel?: RTCDataChannel;
  private resolve?: (value?: unknown) => void;
  private ws?: WebSocket;
  private peer?: RTCPeerConnection;
  private candidates: RTCIceCandidateInit[] = [];
  private wasRemote = false;
  private timeout?: ReturnType<typeof setTimeout>;
  private lost = false;
  /** Gọi 1 lần khi mất kết nối tới server (server crash / khởi động lại). */
  onLost?: () => void;

  private markLost() {
    if (this.lost || !this.channel) return; // chỉ tính khi đã từng kết nối xong
    this.lost = true;
    this.onLost?.();
  }

  constructor(opts?: Xash3DOptions) {
    super(opts);
    const net = new Net(this);
    this.net = net;
    // Gửi / nhận gói tin trên bộ nhớ hiện tại của engine. Bản gốc của engine 1.0.0 dùng em.HEAPU8
    // (bản chụp, hỏng khi bộ nhớ tăng): xem wasmmem.ts.
    type Em = { HEAPU8: Uint8Array };
    const em = () => (net as unknown as { em: Em }).em;
    net.sendto = ((_fd: number, packets: number, sizes: number, count: number, _seq: number, to: number) => {
      const u8 = heapU8(em().HEAPU8);
      const dv = new DataView(u8.buffer);
      const ip = [u8[to + 4], u8[to + 5], u8[to + 6], u8[to + 7]];
      const port = (u8[to + 2] << 8) | u8[to + 3];
      let total = 0;
      for (let i = 0; i < count; i++) {
        const size = dv.getInt32(sizes + i * 4, true);
        const ptr = dv.getInt32(packets + i * 4, true);
        total += size;
        this.sendto({ data: u8.slice(ptr, ptr + size), ip, port } as Packet);
      }
      return total;
    }) as typeof net.sendto;
    net.recvfrom = ((_fd: number, buf: number, len: number, _flags: number, src: number, addrlen: number) => {
      const packet = net.incoming.dequeue();
      if (!packet) return -1;
      const data = packet.data as ArrayBuffer | Uint8Array | { buffer: ArrayBuffer };
      const bytes =
        data instanceof Uint8Array ? data : new Uint8Array((data as { buffer?: ArrayBuffer }).buffer ?? (data as ArrayBuffer));
      const n = Math.min(len, bytes.length);
      const u8 = heapU8(em().HEAPU8);
      if (n > 0) u8.set(bytes.subarray(0, n), buf);
      if (src) {
        const dv = new DataView(u8.buffer);
        dv.setInt16(src, 2, true); // AF_INET
        u8[src + 2] = (packet.port >> 8) & 0xff;
        u8[src + 3] = packet.port & 0xff;
        u8.set(packet.ip.slice(0, 4), src + 4);
      }
      if (addrlen) new DataView(u8.buffer).setInt32(addrlen, 16, true);
      return n;
    }) as typeof net.recvfrom;
  }

  async init() {
    await Promise.all([super.init(), this.connect()]);
  }

  initConnection() {
    if (this.peer) return;

    const peer = new RTCPeerConnection();
    this.peer = peer;
    peer.onconnectionstatechange = () => {
      // Bỏ qua kết nối cũ đã bị thay (thử lại bắt tay).
      if (peer !== this.peer) return;
      if (peer.connectionState === 'failed' || peer.connectionState === 'closed') this.markLost();
    };
    this.peer.onicecandidate = (e) => {
      if (!e.candidate) {
        return;
      }
      this.wsSend('candidate', e.candidate.toJSON());
    };
    this.peer.ontrack = (e) => {
      const el = document.createElement(e.track.kind) as HTMLAudioElement;
      el.srcObject = e.streams[0];
      el.autoplay = true;
      el.controls = true;
      document.body.appendChild(el);

      e.track.onmute = () => {
        el.play();
      };

      e.streams[0].onremovetrack = () => {
        if (el.parentNode) {
          el.parentNode.removeChild(el);
        }
      };
    };
    let channelsCount = 0;
    this.peer.ondatachannel = (e) => {
      if (e.channel.label === 'write') {
        e.channel.onmessage = (ee) => {
          const packet: Packet = {
            ip: [127, 0, 0, 1],
            port: 8080,
            data: ee.data,
          };
          if (ee.data.arrayBuffer) {
            ee.data.arrayBuffer().then((data: Int8Array) => {
              packet.data = data;
              this.net!.incoming.enqueue(packet);
            });
          } else {
            this.net!.incoming.enqueue(packet);
          }
        };
      }
      e.channel.onopen = () => {
        channelsCount += 1;
        if (e.channel.label === 'read') {
          this.channel = e.channel;
        }
        e.channel.onclose = () => {
          if (e.channel === this.channel) this.markLost();
        };
        if (channelsCount === 2) {
          if (this.resolve) {
            const r = this.resolve;
            this.resolve = undefined;
            if (this.timeout) {
              clearTimeout(this.timeout);
              this.timeout = undefined;
            }
            r();
          }
        }
      };
    };
  }

  private wsSend(event: string, data: unknown) {
    this.ws?.send(
      JSON.stringify({
        event,
        data,
      })
    );
  }

  async connect() {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.attempt();
    });
  }

  // Bắt tay WebRTC qua WebSocket. Nếu không xong trong 10 giây (server đang khởi động lại,
  // trang vừa tự tải lại sau crash) thì dọn kết nối dở và thử lại, tránh kẹt ở màn hình tải.
  private attempt() {
    this.channel = undefined;
    try {
      this.ws?.close();
    } catch {
      /* đã đóng */
    }
    try {
      this.peer?.close();
    } catch {
      /* đã đóng */
    }
    this.peer = undefined;
    this.candidates = [];
    this.wasRemote = false;
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = setTimeout(() => {
      if (this.resolve) {
        console.warn('WebRTC: chưa kết nối được, thử lại');
        this.attempt();
      }
    }, 10_000);

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const host = window.location.host;
    this.ws = new WebSocket(`${protocol}://${host}/websocket`);
    const handler = async (e: MessageEvent) => {
      const parsed = JSON.parse(e.data);
      switch (parsed.event) {
        case 'offer':
          await this.peer!.setRemoteDescription(parsed.data);
          const answer = await this.peer!.createAnswer();
          await this.peer!.setLocalDescription(answer);
          this.wsSend('answer', answer);
          if (!this.wasRemote) {
            this.wasRemote = true;
            this.candidates.forEach((c) => this.peer!.addIceCandidate(c));
            this.candidates = [];
          }
          break;
        case 'candidate':
          if (this.wasRemote) {
            await this.peer!.addIceCandidate(parsed.data);
          } else {
            this.candidates.push(parsed.data);
          }
          break;
      }
    };
    this.ws!.onopen = () => {
      this.initConnection();
    };
    this.ws.addEventListener('message', handler);
  }

  sendto(packet: Packet) {
    if (!this.channel) return;
    this.channel.send(packet.data);
  }
}
