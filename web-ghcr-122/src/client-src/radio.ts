// Giọng radio theo nhân vật: nhân vật nữ (Angelina = leet, Choi Ji Yoon = gsg9) nói giọng nữ.
//
// Khi có người dùng radio, server gửi cho client tin "SendAudio": <số người gửi><mã câu, vd.
// %!MRAD_COVERME><cao độ>. Client CS tra mã trong sound/sentences.txt rồi phát radio/<file>.wav, cùng
// một giọng cho mọi nhân vật. Client này không in chữ radio ra console, nên không đọc chữ được.
// Cách làm: bọc hàm nhận tin SendAudio của client (con trỏ hàm = 1 ô trong bảng hàm wasm):
// - người gửi dùng model nữ và có file giọng nữ (sound/radio_f/<file>.wav trong custom-pack, giọng đọc
//   máy đã lọc thành tiếng bộ đàm): phát giọng nữ, không chuyển tin cho client (không ra tiếng gốc);
// - còn lại (nhân vật nam, bot, âm thanh thắng / thua hiệp): chuyển nguyên cho client như cũ.
// Model từng người lấy từ /live/score.json (watchdog hỏi `clientinfo`), số người gửi = slot + 1.
import { getSettings } from './settings';
import { hookUserMsg, reader } from './usermsg';

type FS = { readFile(path: string): Uint8Array; writeFile(path: string, data: Uint8Array): void };

export const FEMALE_MODELS = new Set(['leet', 'gsg9']);

const female = new Map<string, Uint8Array>(); // tên file (vd. ct_coverme) -> wav giọng nữ
const sentences = new Map<string, string>(); // MRAD_COVERME -> ct_coverme
const decoded = new Map<string, AudioBuffer>();
let ctx: AudioContext | null = null;

/** Gọi sau khi giải nén các gói game: nạp giọng nữ + bảng mã câu radio. */
export function prepareRadio(fs: FS) {
  try {
    const txt = new TextDecoder().decode(fs.readFile('/rodir/cstrike/sound/sentences.txt'));
    for (const m of txt.matchAll(/^(MRAD_\w+)\s+radio\/(\w+)/gm)) sentences.set(m[1], m[2]);
  } catch {
    prepareDeath(fs);
    return;
  }
  for (const id of new Set(sentences.values())) {
    try {
      female.set(id, fs.readFile(`/rodir/cstrike/sound/radio_f/${id}.wav`).slice());
    } catch {
      /* câu này không có giọng nữ (thắng / thua hiệp…): giữ tiếng gốc */
    }
  }
  console.log(`radio: ${female.size} câu có giọng nữ`);
  prepareDeath(fs);
}

async function play(key: string, bytes: Uint8Array | undefined, volume = 1) {
  if (!bytes || volume <= 0) return;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  let buf = decoded.get(key);
  if (!buf) {
    try {
      buf = await ctx.decodeAudioData(bytes.slice().buffer);
    } catch {
      return;
    }
    decoded.set(key, buf);
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const gain = ctx.createGain();
  gain.gain.value = getSettings().volume * volume;
  src.connect(gain).connect(ctx.destination);
  src.start();
}
const playFemale = (id: string) => play(`radio:${id}`, female.get(id));

// ---- Tiếng chết theo nhân vật ----
// Tiếng chết là âm thanh 3D engine phát theo vị trí, không chặn riêng được từng người. Nên tắt tiếng
// chết gốc (player/die1-3, death6) trong engine và tự phát khi console báo "X killed Y": nạn nhân dùng
// nhân vật nữ thì phát tiếng của nhân vật đó (sound/female/<model>/, lấy từ bộ model CSO), còn lại
// phát tiếng gốc. Bị hạ bằng headshot: tiếng headshot của nhân vật nữ.
const DIE_ORIG = ['die1', 'die2', 'die3', 'death6'];
const maleDie: Uint8Array[] = [];
const femaleDie = new Map<string, Uint8Array[]>(); // model -> die1..4
const femaleHead = new Map<string, Uint8Array[]>(); // model -> headshot1..2

function prepareDeath(fs: FS & { writeFile(path: string, data: Uint8Array): void }) {
  for (const model of FEMALE_MODELS) {
    const read = (names: string[]) =>
      names.flatMap((n) => {
        try {
          return [fs.readFile(`/rodir/cstrike/sound/female/${model}/${n}.wav`).slice()];
        } catch {
          return [];
        }
      });
    femaleDie.set(model, read(['die1', 'die2', 'die3', 'die4']));
    femaleHead.set(model, read(['headshot1', 'headshot2']));
  }
  if (![...femaleDie.values()].some((l) => l.length)) return; // gói cũ chưa có tiếng nữ: giữ nguyên
  const silent = silentWav();
  for (const n of DIE_ORIG) {
    const path = `/rodir/cstrike/sound/player/${n}.wav`;
    try {
      maleDie.push(fs.readFile(path).slice());
      fs.writeFile(path, silent);
    } catch {
      /* bỏ qua */
    }
  }
  console.log(`tiếng chết: ${maleDie.length} gốc, nữ ${[...femaleDie.values()].map((l) => l.length).join('+')}`);
}

/** Phát tiếng chết của nạn nhân. volume 0..1 (theo khoảng cách). */
export function playDeath(model: string | undefined, headshot: boolean, volume: number) {
  if (!maleDie.length) return; // chưa tắt tiếng gốc: engine tự phát
  const m = model ?? '';
  if (FEMALE_MODELS.has(m)) {
    const head = femaleHead.get(m) ?? [];
    const list = headshot && head.length ? head : femaleDie.get(m) ?? [];
    const i = Math.floor(Math.random() * list.length);
    if (list.length) return void play(`die:${m}:${headshot && head.length ? 'h' : 'd'}${i}`, list[i], volume);
  }
  const i = Math.floor(Math.random() * maleDie.length);
  void play(`die:m${i}`, maleDie[i], volume);
}

// WAV PCM 8-bit mono 11025 Hz, 0,05 giây im lặng
function silentWav(): Uint8Array {
  const n = 551;
  const b = new Uint8Array(44 + n);
  const v = new DataView(b.buffer);
  const str = (o: number, t: string) => [...t].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 11025, true);
  v.setUint32(28, 11025, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, 'data');
  v.setUint32(40, n, true);
  b.fill(128, 44);
  return b;
}

/**
 * Bọc tin SendAudio (usermsg.ts). `modelOf(số người gửi)` trả model của người đó.
 * Gọi khi đã vào game (client đã đăng ký tin). Trả true nếu đã bọc.
 */
export function hookRadio(modelOf: (ent: number) => string | undefined): boolean {
  if (!female.size) return false;
  return hookUserMsg('SendAudio', (buf, size, mem) => {
    const r = reader(mem, buf, size);
    const ent = r.byte();
    const code = r.string(); // "%!MRAD_COVERME"
    const id = code.startsWith('%!') ? sentences.get(code.slice(2)) : undefined;
    if (id && female.has(id) && FEMALE_MODELS.has(modelOf(ent) ?? '')) {
      void playFemale(id);
      return true; // không chuyển cho client: không phát giọng gốc
    }
    return false;
  });
}
