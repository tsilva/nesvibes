// iNES cartridges share the RAM windows and nametable wiring. Mapper registers control banks and IRQs.
const NROM = 0, MMC1 = 1, UXROM = 2, CNROM = 3, MMC3 = 4;
const SINGLE_LOWER = 0, SINGLE_UPPER = 1, VERTICAL = 2, HORIZONTAL = 3;

function loadCartridge(bytes) {
  if (bytes.length < 16) throw new Error("ROM is too small to contain an iNES header");
  if (bytes[0] !== 0x4e || bytes[1] !== 0x45 || bytes[2] !== 0x53 || bytes[3] !== 0x1a)
    throw new Error("ROM does not contain a valid iNES header");
  const [prgBanks, chrBanks, flags, flags7] = bytes.slice(4, 8);
  if (flags & 4) throw new Error("Trainer ROMs are not supported");
  const mapper = (flags >> 4) | (flags7 & 0xf0);
  if (mapper > MMC3)
    throw new Error(`Unsupported mapper ${mapper}. This build supports mappers 0, 1, 2, 3, and 4.`);

  const chrStart = 16 + prgBanks * 0x4000;
  const prg = bytes.slice(16, chrStart);
  const chr = chrBanks ? bytes.slice(chrStart, chrStart + chrBanks * 0x2000) : new Uint8Array(0x2000);
  const ram = new Uint8Array((bytes[8] || 1) * 0x2000);
  const fourScreen = Boolean(flags & 8);
  let mirror = mapper !== MMC1 && (flags & 1) ? VERTICAL : HORIZONTAL;
  let ramEnabled = true, protectedRam = false;
  let prgBank = 0, chrBank = 0, upperChr = 0, control = 0x0c, shift = 0x10;
  const banks = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]);
  let select = 0, irqLatch = 0, irqCounter = 0;
  let reload = false, irqEnabled = false, irq = false;

  function bankAddress(rom, address, bank, bits) {
    const count = Math.max(1, rom.length >> bits);
    return ((bank % count) << bits) + (address & ((1 << bits) - 1));
  }
  function readPrg(addr) {
    if (mapper === NROM || mapper === CNROM)
      return prg[prg.length === 0x4000 ? addr & 0x3fff : addr - 0x8000];
    const upper = addr >= 0xc000;
    if (mapper === MMC3) {
      const slot = (addr - 0x8000) >> 13;
      const last = (prg.length >> 13) - 1;
      const switchSlot = select & 0x40 ? 2 : 0;
      if (slot === 3) return prg[bankAddress(prg, addr, last, 13)];
      if (slot === 1) return prg[bankAddress(prg, addr, banks[7], 13)];
      const bank = slot === switchSlot ? banks[6] : Math.max(0, last - 1);
      return prg[bankAddress(prg, addr, bank, 13)];
    }
    const mode = (control >> 2) & 3; // UxROM stays in fixed-last-bank mode.
    let bank = prgBank;
    if (mode < 2) bank = (prgBank & 0x0e) + Number(upper);
    else if (mode === 2 && !upper) bank = 0;
    else if (mode === 3 && upper) bank = (prg.length >> 14) - 1;
    return prg[bankAddress(prg, addr, bank, 14)];
  }
  function chrAddress(addr) {
    if (mapper === CNROM) return bankAddress(chr, addr, chrBank, 13);
    if (mapper === MMC1) {
      const upper = addr >> 12;
      const bank = control & 0x10 ? (upper ? upperChr : chrBank) : (chrBank & 0x1e) + upper;
      return bankAddress(chr, addr, bank, 12);
    }
    if (mapper !== MMC3) return chr.length ? addr % chr.length : 0;
    // MMC3 can swap its two 2 KiB pairs with the four 1 KiB banks.
    const slot = (addr >> 10) ^ (select & 0x80 ? 4 : 0);
    const bank = slot < 4 ? banks[slot >> 1] + (slot & 1) : banks[slot - 2];
    return bankAddress(chr, addr, bank, 10);
  }
  function writeMMC1(addr, value) {
    if (value & 0x80) {
      shift = 0x10;
      control |= 0x0c;
      mirror = control & 3;
      return;
    }
    const commit = shift & 1;
    shift = (shift >> 1) | ((value & 1) << 4);
    if (!commit) return;
    if (addr < 0xa000) {
      control = shift;
      mirror = control & 3;
    } else if (addr < 0xc000) chrBank = shift;
    else if (addr < 0xe000) upperChr = shift;
    else {
      prgBank = shift & 15;
      ramEnabled = !(shift & 0x10);
    }
    shift = 0x10;
  }
  function writePrg(addr, value) {
    if (mapper === UXROM) prgBank = value;
    if (mapper === CNROM) chrBank = value;
    if (mapper === MMC1) writeMMC1(addr, value);
    if (mapper !== MMC3) return;
    switch (addr & 0xe001) {
      case 0x8000: select = value; break;
      case 0x8001: banks[select & 7] = (select & 7) < 2 ? value & 0xfe : value; break;
      case 0xa000: mirror = value & 1 ? HORIZONTAL : VERTICAL; break;
      case 0xa001:
        protectedRam = Boolean(value & 0x40);
        ramEnabled = Boolean(value & 0x80);
        break;
      case 0xc000: irqLatch = value; break;
      case 0xc001: reload = true; break;
      case 0xe000: irqEnabled = irq = false; break;
      case 0xe001: irqEnabled = true; break;
    }
  }
  function nametable(addr) {
    if (fourScreen) return addr & 0x0fff;
    const offset = addr & 0x03ff;
    if (mirror === SINGLE_LOWER) return offset;
    if (mirror === SINGLE_UPPER) return offset | 0x400;
    return offset | ((mirror === VERTICAL ? addr : addr >> 1) & 0x400);
  }
  return {
    fourScreen, nametable, readPrg, writePrg, hasIRQ: () => irq,
    readChr: addr => chr[chrAddress(addr)],
    writeChr(addr, value) { if (!chrBanks) chr[chrAddress(addr)] = value; },
    readPrgRam: addr => ramEnabled ? ram[addr - 0x6000] : 0,
    writePrgRam(addr, value) { if (ramEnabled && !protectedRam) ram[addr - 0x6000] = value; },
    clockScanline() {
      irqCounter = reload || !irqCounter ? irqLatch : irqCounter - 1;
      reload = false;
      if (!irqCounter && irqEnabled) irq = true;
    },
  };
}

// Pack RGBA bytes in native order so each canvas pixel takes one write.
const NES_PALETTE = new Uint32Array(new Uint8Array([
  0x7c7c7c, 0x0000fc, 0x0000bc, 0x4428bc, 0x940084, 0xa80020, 0xa81000, 0x881400,
  0x503000, 0x007800, 0x006800, 0x005800, 0x004058, 0x000000, 0x000000, 0x000000,
  0xbcbcbc, 0x0078f8, 0x0058f8, 0x6844fc, 0xd800cc, 0xe40058, 0xf83800, 0xe45c10,
  0xac7c00, 0x00b800, 0x00a800, 0x00a844, 0x008888, 0x000000, 0x000000, 0x000000,
  0xf8f8f8, 0x3cbcfc, 0x6888fc, 0x9878f8, 0xf878f8, 0xf85898, 0xf87858, 0xfca044,
  0xf8b800, 0xb8f818, 0x58d854, 0x58f898, 0x00e8d8, 0x787878, 0x000000, 0x000000,
  0xfcfcfc, 0xa4e4fc, 0xb8b8f8, 0xd8b8f8, 0xf8b8f8, 0xf8a4c0, 0xf0d0b0, 0xfce0a8,
  0xf8d878, 0xd8f878, 0xb8f8b8, 0xb8f8d8, 0x00fcfc, 0xf8d8f8, 0x000000, 0x000000,
].flatMap(rgb => [rgb >> 16, rgb >> 8, rgb, 255])).buffer);

function createPPU(cart, pixels) {
  const frame = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4);
  const tables = new Uint8Array(cart.fourScreen ? 4096 : 2048);
  const palette = new Uint8Array(32), oam = new Uint8Array(256), sprites = [];
  const ppu = { scanline: 261, cycle: 0, status: 0, frameReady: false, nmiPending: false, cachedTile: -1 };
  let ctrl = 0, mask = 0, oamAddr = 0, buffer = 0, openBus = 0;
  // PPU scroll registers: current and temporary VRAM addresses, fine X and write latch.
  let v = 0, t = 0, fineX = 0, secondWrite = false, lineBase = 0;
  const paletteIndex = addr => addr & (addr & 3 ? 31 : 15);
  function read(addr) {
    addr &= 0x3fff;
    if (addr < 0x2000) return cart.readChr(addr);
    return addr < 0x3f00 ? tables[cart.nametable(addr)] : palette[paletteIndex(addr)];
  }
  function advance() { v = (v + (ctrl & 4 ? 32 : 1)) & 0x7fff; }
  function readRegister(addr) {
    const reg = addr & 7;
    if (reg === 2) {
      openBus = (ppu.status & 0xe0) | (openBus & 31);
      ppu.status &= ~0x80;
      secondWrite = false;
    } else if (reg === 4) openBus = oam[oamAddr];
    else if (reg === 7) {
      // Palette reads bypass the buffer but refill it from the mirrored nametable.
      const address = v & 0x3fff;
      openBus = address >= 0x3f00 ? read(address) : buffer;
      buffer = read(address >= 0x3f00 ? address - 0x1000 : address);
      advance();
    }
    return openBus;
  }
  function writeRegister(addr, value) {
    ppu.cachedTile = -1;
    openBus = value;
    switch (addr & 7) {
      case 0:
        if (~ctrl & value & ppu.status & 0x80) ppu.nmiPending = true;
        ctrl = value;
        t = (t & 0xf3ff) | ((value & 3) << 10);
        break;
      case 1: mask = value; break;
      case 3: oamAddr = value; break;
      case 4:
        oam[oamAddr] = value;
        oamAddr = (oamAddr + 1) & 0xff;
        break;
      case 5:
        if (secondWrite) t = (t & 0x0c1f) | ((value & 7) << 12) | ((value & 0xf8) << 2);
        else {
          t = (t & 0x7fe0) | (value >> 3);
          fineX = value & 7;
        }
        secondWrite = !secondWrite;
        break;
      case 6:
        if (secondWrite) v = t = (t & 0x7f00) | value;
        else t = (t & 0xff) | ((value & 0x3f) << 8);
        secondWrite = !secondWrite;
        break;
      case 7: {
        const address = v & 0x3fff;
        if (address < 0x2000) cart.writeChr(address, value);
        else if (address < 0x3f00) tables[cart.nametable(address)] = value;
        else palette[paletteIndex(address)] = value & 63;
        advance();
      }
    }
  }
  function writeOamDma(bytes) {
    oam.set(bytes.subarray(0, 256 - oamAddr), oamAddr);
    oam.set(bytes.subarray(256 - oamAddr));
  }
  function scrollX(address, tiles) {
    const x = (address & 31) + tiles;
    return ((address & ~31) | (x & 31)) ^ (x < 0 || x >= 32 ? 0x400 : 0);
  }
  function incrementY() {
    if ((v & 0x7000) !== 0x7000) return v + 0x1000;
    const y = (v >> 5) & 31;
    if (y === 29) return (v & ~0x73e0) ^ 0x0800;
    return (v & ~0x73e0) | (((y + 1) & 31) << 5);
  }
  function pattern(address, bit) {
    return ((read(address) >> bit) & 1) | (((read(address + 8) >> bit) & 1) << 1);
  }
  // Reuse a tile's bitplanes until a register or mapper write changes the view.
  let low = 0, high = 0, group = 0;
  function background(x) {
    if (!(mask & 8) || (x < 8 && !(mask & 2))) return 0;
    const column = (x + fineX) >> 3;
    if (column !== ppu.cachedTile) {
      ppu.cachedTile = column;
      const tile = scrollX(lineBase, column);
      const tileX = tile & 31, tileY = (tile >> 5) & 31;
      const id = read(0x2000 | (tile & 0x0fff));
      const attr = read(0x23c0 | (tile & 0xc00) | ((tileY >> 2) << 3) | (tileX >> 2));
      group = (attr >> (((tileY & 2) << 1) | (tileX & 2))) & 3;
      const address = (ctrl & 0x10 ? 0x1000 : 0) + id * 16 + (tile >> 12);
      low = read(address);
      high = read(address + 8);
    }
    const bit = 7 - ((x + fineX) & 7);
    const pixel = ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
    return pixel ? group * 4 + pixel : 0;
  }
  function startLine(y) {
    ppu.cachedTile = -1;
    lineBase = scrollX(v, -2); // Rewind both prefetched tiles.
    sprites.length = 0;
    for (let i = 0; i < 256; i += 4) {
      const row = y - oam[i] - 1;
      if (row < 0 || row >= (ctrl & 0x20 ? 16 : 8)) continue;
      if (sprites.length === 8) {
        ppu.status |= 0x20;
        break;
      }
      sprites.push({ row, tile: oam[i + 1], flags: oam[i + 2], x: oam[i + 3], first: i === 0 });
    }
  }
  function spriteColor(screenX, bg) {
    if (!(mask & 16) || (screenX < 8 && !(mask & 4))) return bg;
    const tall = ctrl & 0x20;
    for (const { row, tile, flags, x, first } of sprites) {
      const col = screenX - x;
      if (col < 0 || col >= 8) continue;
      const y = flags & 0x80 ? (tall ? 15 : 7) - row : row;
      // In 8x16 mode the tile's low bit selects the pattern table.
      const base = tall ? (tile & 1) * 0x1000 : (ctrl & 8 ? 0x1000 : 0);
      const offset = tall ? (tile & 0xfe) * 16 + y + (y & 8) : tile * 16 + y;
      const pixel = pattern(base + offset, flags & 0x40 ? col : 7 - col);
      if (!pixel) continue;
      if (first && bg && screenX < 255) ppu.status |= 0x40;
      return bg && (flags & 0x20) ? bg : 16 + (flags & 3) * 4 + pixel;
    }
    return bg;
  }
  function runCycles(dots) {
    while (dots-- > 0) {
      const { scanline, cycle } = ppu;
      const visible = scanline < 240, preRender = scanline === 261, drawing = cycle >= 1 && cycle <= 256;
      if (preRender && cycle === 1) ppu.status &= ~0xe0;
      if (scanline === 241 && cycle === 1) {
        ppu.status |= 0x80;
        ppu.frameReady = true;
        if (ctrl & 0x80) ppu.nmiPending = true;
      }
      if (visible && cycle === 0) startLine(scanline);
      if (visible && drawing) {
        const x = cycle - 1;
        const index = spriteColor(x, background(x));
        frame[scanline * 256 + x] = NES_PALETTE[palette[index]];
      }
      if ((mask & 0x18) && (visible || preRender)) {
        if ((drawing || (cycle >= 321 && cycle <= 336)) && !(cycle & 7)) v = scrollX(v, 1);
        if (cycle === 256) v = incrementY();
        if (cycle === 257) v = (v & ~0x041f) | (t & 0x041f);
        if (preRender && cycle >= 280 && cycle <= 304) v = (v & ~0x7be0) | (t & 0x7be0);
        if (visible && cycle === 260) cart.clockScanline();
      }
      ppu.cycle = cycle === 340 ? 0 : cycle + 1;
      if (!ppu.cycle) ppu.scanline = (scanline + 1) % 262;
    }
  }
  return Object.assign(ppu, { readRegister, writeRegister, writeOamDma, runCycles });
}

// 6502 instruction metadata is shared by the CPU and the debugger.
const CARRY = 1, ZERO = 2, INTERRUPT = 4, DECIMAL = 8, BREAK = 16, UNUSED = 32, OVERFLOW = 64, NEGATIVE = 128;
const OPCODES = new Array(256);
// Each row lists hexadecimal opcode:mnemonic pairs with the same length and timing.
function define(mode, length, cycles, entries, pageCycle = false) {
  for (const pair of entries.split(/\s+/)) {
    const [code, name] = pair.split(":");
    OPCODES[parseInt(code, 16)] = { name, mode, length, cycles, pageCycle };
  }
}
define("accumulator", 1, 2, "0a:ASL 2a:ROL 4a:LSR 6a:ROR");
define("implied", 1, 2, "18:CLC 1a:NOP 38:SEC 3a:NOP 58:CLI 5a:NOP 78:SEI 7a:NOP 88:DEY");
define("implied", 1, 2, "8a:TXA 98:TYA 9a:TXS a8:TAY aa:TAX b8:CLV ba:TSX c8:INY ca:DEX");
define("implied", 1, 2, "d8:CLD da:NOP e8:INX ea:NOP f8:SED fa:NOP");
define("implied", 1, 3, "08:PHP 48:PHA");
define("implied", 1, 4, "28:PLP 68:PLA");
define("implied", 1, 6, "40:RTI 60:RTS");
define("implied", 1, 7, "00:BRK");
define("immediate", 2, 2, "09:ORA 29:AND 49:EOR 69:ADC a0:LDY a2:LDX a9:LDA c0:CPY c9:CMP");
define("immediate", 2, 2, "e0:CPX e9:SBC");
define("indexedIndirect", 2, 6, "01:ORA 21:AND 41:EOR 61:ADC 81:STA a1:LDA c1:CMP e1:SBC");
define("indirectIndexed", 2, 5, "11:ORA 31:AND 51:EOR 71:ADC b1:LDA d1:CMP f1:SBC", true);
define("indirectIndexed", 2, 6, "91:STA");
define("relative", 2, 2, "10:BPL 30:BMI 50:BVC 70:BVS 90:BCC b0:BCS d0:BNE f0:BEQ");
define("zeroPage", 2, 3, "04:NOP 05:ORA 24:BIT 25:AND 44:NOP 45:EOR 64:NOP 65:ADC 84:STY");
define("zeroPage", 2, 3, "85:STA 86:STX a4:LDY a5:LDA a6:LDX c4:CPY c5:CMP e4:CPX e5:SBC");
define("zeroPage", 2, 5, "06:ASL 26:ROL 46:LSR 66:ROR c6:DEC e6:INC");
define("zeroPageX", 2, 4, "14:NOP 15:ORA 34:NOP 35:AND 54:NOP 55:EOR 74:NOP 75:ADC 94:STY");
define("zeroPageX", 2, 4, "95:STA b4:LDY b5:LDA d4:NOP d5:CMP f4:NOP f5:SBC");
define("zeroPageX", 2, 6, "16:ASL 36:ROL 56:LSR 76:ROR d6:DEC f6:INC");
define("zeroPageY", 2, 4, "96:STX b6:LDX");
define("absolute", 3, 3, "4c:JMP");
define("absolute", 3, 4, "0c:NOP 0d:ORA 2c:BIT 2d:AND 4d:EOR 6d:ADC 8c:STY 8d:STA 8e:STX");
define("absolute", 3, 4, "ac:LDY ad:LDA ae:LDX cc:CPY cd:CMP ec:CPX ed:SBC");
define("absolute", 3, 6, "0e:ASL 20:JSR 2e:ROL 4e:LSR 6e:ROR ce:DEC ee:INC");
define("absoluteX", 3, 4, "1c:NOP 1d:ORA 3c:NOP 3d:AND 5c:NOP 5d:EOR 7c:NOP 7d:ADC bc:LDY", true);
define("absoluteX", 3, 4, "bd:LDA dc:NOP dd:CMP fc:NOP fd:SBC", true);
define("absoluteX", 3, 5, "9d:STA");
define("absoluteX", 3, 7, "1e:ASL 3e:ROL 5e:LSR 7e:ROR de:DEC fe:INC");
define("absoluteY", 3, 4, "19:ORA 39:AND 59:EOR 79:ADC b9:LDA be:LDX d9:CMP f9:SBC", true);
define("absoluteY", 3, 5, "99:STA");
define("indirect", 3, 5, "6c:JMP");

// Both zero-page pointers and indirect JMP wrap within the pointer's page.
function readPointer(read, address) {
  const low = read(address), high = read((address & 0xff00) | ((address + 1) & 255));
  return low === null || high === null ? null : low | (high << 8);
}
function resolveOperand(mode, operand, pc, cpu, read) {
  switch (mode) {
    case "immediate": return (pc - 1) & 0xffff;
    case "relative": return (pc + (operand < 128 ? operand : operand - 256)) & 0xffff;
    case "zeroPageX": return (operand + cpu.x) & 255;
    case "zeroPageY": return (operand + cpu.y) & 255;
    case "absoluteX": return (operand + cpu.x) & 0xffff;
    case "absoluteY": return (operand + cpu.y) & 0xffff;
    case "indirect": return readPointer(read, operand);
    case "indexedIndirect": return readPointer(read, (operand + cpu.x) & 255);
    case "indirectIndexed": return (readPointer(read, operand) + cpu.y) & 0xffff;
    default: return operand;
  }
}

function createCPU({ read, write, ppu, hasIRQ }) {
  const word = addr => read(addr) | (read((addr + 1) & 0xffff) << 8);
  const cpu = { a: 0, x: 0, y: 0, s: 0xfd, p: INTERRUPT | UNUSED, pc: word(0xfffc), stallCycles: 7 };
  function flag(bit, enabled) { cpu.p = enabled ? cpu.p | bit : cpu.p & ~bit; }
  // Loads and ALU results update the zero and negative flags.
  function zn(value) {
    flag(ZERO, (value & 255) === 0);
    flag(NEGATIVE, value & 128);
    return value;
  }
  function store(addr, value) {
    const stall = write(addr, value & 255);
    if (stall) cpu.stallCycles += stall + (ppu.cycle & 1);
  }
  function push(value) {
    store(0x100 | cpu.s, value);
    cpu.s = (cpu.s - 1) & 255;
  }
  function pull() {
    cpu.s = (cpu.s + 1) & 255;
    return read(0x100 | cpu.s);
  }
  function pushWord(value) {
    push(value >> 8);
    push(value);
  }
  const pullWord = () => pull() | (pull() << 8);
  const pullStatus = () => (pull() & ~BREAK) | UNUSED;
  function interrupt(vector, software = false) {
    pushWord(cpu.pc);
    push((cpu.p & ~BREAK) | UNUSED | (software ? BREAK : 0));
    cpu.p |= INTERRUPT;
    cpu.pc = word(vector);
    return 7;
  }
  function add(value) {
    const sum = cpu.a + value + (cpu.p & CARRY);
    flag(CARRY, sum > 255);
    flag(OVERFLOW, ~(cpu.a ^ value) & (cpu.a ^ sum) & 128);
    cpu.a = zn(sum & 255);
  }
  function compare(reg, value) {
    flag(CARRY, reg >= value);
    zn(reg - value);
  }
  function modify(name, addr) {
    const value = addr === null ? cpu.a : read(addr);
    let result;
    if (name === "INC" || name === "DEC") result = value + (name === "INC" ? 1 : -1);
    else {
      const left = name === "ASL" || name === "ROL";
      const carry = name.startsWith("R") && (cpu.p & CARRY);
      flag(CARRY, value & (left ? 128 : 1));
      result = left ? (value << 1) | (carry ? 1 : 0) : (value >> 1) | (carry ? 128 : 0);
    }
    if (addr === null) cpu.a = zn(result & 255);
    else store(addr, zn(result & 255));
  }
  function step() {
    if (cpu.stallCycles) {
      cpu.stallCycles--;
      return 1;
    }
    if (ppu.nmiPending) {
      ppu.nmiPending = false;
      return interrupt(0xfffa);
    }
    if (!(cpu.p & INTERRUPT) && hasIRQ()) return interrupt(0xfffe);
    const pc = cpu.pc, opcode = read(pc), meta = OPCODES[opcode];
    if (!meta) {
      cpu.pc = (pc + 1) & 0xffff;
      const code = opcode.toString(16).padStart(2, "0");
      throw new Error(`Unsupported opcode 0x${code} at 0x${pc.toString(16).padStart(4, "0")}`);
    }
    const { name, mode, length, cycles, pageCycle } = meta;
    const start = (pc + 1) & 0xffff;
    cpu.pc = (pc + length) & 0xffff;
    let operand = null;
    if (length === 3) operand = word(start);
    else if (length === 2 && mode !== "immediate") operand = read(start);
    const addr = resolveOperand(mode, operand, cpu.pc, cpu, read);
    if (mode === "relative") {
      // Branch opcodes pair a flag in bits 6-7 with the desired state in bit 5.
      const bit = [NEGATIVE, OVERFLOW, CARRY, ZERO][opcode >> 6];
      if (Boolean(cpu.p & bit) !== Boolean(opcode & 0x20)) return cycles;
      const crossed = (cpu.pc ^ addr) & 0xff00;
      cpu.pc = addr;
      return cycles + (crossed ? 2 : 1);
    }
    switch (name) {
      case "LDA": cpu.a = zn(read(addr)); break;
      case "LDX": cpu.x = zn(read(addr)); break;
      case "LDY": cpu.y = zn(read(addr)); break;
      case "STA": store(addr, cpu.a); break;
      case "STX": store(addr, cpu.x); break;
      case "STY": store(addr, cpu.y); break;
      case "TAX": cpu.x = zn(cpu.a); break;
      case "TAY": cpu.y = zn(cpu.a); break;
      case "TSX": cpu.x = zn(cpu.s); break;
      case "TXA": cpu.a = zn(cpu.x); break;
      case "TYA": cpu.a = zn(cpu.y); break;
      case "TXS": cpu.s = cpu.x; break;
      case "INX": cpu.x = zn((cpu.x + 1) & 255); break;
      case "INY": cpu.y = zn((cpu.y + 1) & 255); break;
      case "DEX": cpu.x = zn((cpu.x - 1) & 255); break;
      case "DEY": cpu.y = zn((cpu.y - 1) & 255); break;
      case "ASL": case "LSR": case "ROL": case "ROR": case "INC": case "DEC": modify(name, addr); break;
      case "CMP": compare(cpu.a, read(addr)); break;
      case "CPX": compare(cpu.x, read(addr)); break;
      case "CPY": compare(cpu.y, read(addr)); break;
      case "AND": cpu.a = zn(cpu.a & read(addr)); break;
      case "EOR": cpu.a = zn(cpu.a ^ read(addr)); break;
      case "ORA": cpu.a = zn(cpu.a | read(addr)); break;
      case "ADC": add(read(addr)); break;
      case "SBC": add(read(addr) ^ 255); break;
      case "BIT": {
        const value = read(addr);
        flag(ZERO, !(cpu.a & value));
        flag(NEGATIVE, value & NEGATIVE);
        flag(OVERFLOW, value & OVERFLOW);
        break;
      }
      case "CLC": case "SEC": flag(CARRY, name === "SEC"); break;
      case "CLD": case "SED": flag(DECIMAL, name === "SED"); break;
      case "CLI": case "SEI": flag(INTERRUPT, name === "SEI"); break;
      case "CLV": flag(OVERFLOW, false); break;
      case "PHP": push(cpu.p | BREAK | UNUSED); break;
      case "PHA": push(cpu.a); break;
      case "PLP": cpu.p = pullStatus(); break;
      case "PLA": cpu.a = zn(pull()); break;
      case "BRK":
        cpu.pc = (cpu.pc + 1) & 0xffff;
        return interrupt(0xfffe, true);
      case "RTI":
        cpu.p = pullStatus();
        cpu.pc = pullWord();
        break;
      case "RTS": cpu.pc = (pullWord() + 1) & 0xffff; break;
      case "JSR": case "JMP":
        if (name === "JSR") pushWord(cpu.pc - 1);
        cpu.pc = addr;
        break;
      case "NOP": break;
    }
    // A wrapped low byte is smaller than the index that was added.
    const index = mode === "absoluteX" ? cpu.x : cpu.y;
    return cycles + (pageCycle && (addr & 255) < index ? 1 : 0);
  }
  return Object.assign(cpu, { step });
}

const NTSC_CPU_HZ = 1789773;
const LENGTH_TABLE = [
  10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14,
  12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30,
];
const NOISE_PERIOD = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];
const DUTY = [0b00000010, 0b00000110, 0b00011110, 0b11111001]; // Bit 0 is the first step.
function audioFilter(sampleRate, cutoffHz, highPass) {
  const dt = 1 / sampleRate;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const alpha = (highPass ? rc : dt) / (rc + dt);
  let previous = 0, output = 0;
  return (input) => {
    if (highPass) output = alpha * (output + input - previous);
    else output += alpha * (input - output);
    previous = input;
    return output;
  };
}

function createAPU(audio) {
  // Register order matches the four bits of $4015. Keep control and sweep bytes intact.
  const channels = Array.from({ length: 4 }, () => ({
    enabled: false, control: 0, length: 0, reload: false, period: 0, timer: 0, phase: 0,
    decay: 0, divider: 0, sweep: 0, sweepDivider: 0, sweepReload: false,
  }));
  const [pulse1, pulse2, triangle, noise] = channels;
  noise.period = NOISE_PERIOD[0];
  let shift = 1, tap = 1, linear = 0, dmc = 0;
  let cycle = 0, frameControl = 0, pending = 0, delay = 0, irq = false;
  let rate = 0, sampleClock = 0, high90, high440, low14k;
  function readStatus() {
    let status = irq ? 0x40 : 0;
    irq = false;
    for (let i = 0; i < 4; i++) if (channels[i].length) status |= 1 << i;
    return status;
  }
  function writeRegister(addr, value) {
    if (addr === 0x4011) dmc = value & 127;
    if (addr === 0x4015) {
      channels.forEach((ch, index) => {
        ch.enabled = Boolean(value & (1 << index));
        if (!ch.enabled) ch.length = 0;
      });
    }
    if (addr === 0x4017) {
      if (value & 0x40) irq = false;
      pending = value;
      delay = cycle & 1 ? 3 : 4;
    }
    if (addr >= 0x4010) return;
    const ch = channels[(addr - 0x4000) >> 2];
    switch (addr & 3) {
      case 0: ch.control = value; break;
      case 1:
        ch.sweep = value;
        ch.sweepReload = true;
        break;
      case 2:
        if (ch !== noise) ch.period = (ch.period & 0x700) | value;
        else {
          tap = value & 0x80 ? 6 : 1;
          noise.period = NOISE_PERIOD[value & 15];
        }
        break;
      case 3:
        if (ch !== noise) ch.period = (ch.period & 255) | ((value & 7) << 8);
        if (ch.enabled) ch.length = LENGTH_TABLE[value >> 3];
        if (ch === pulse1 || ch === pulse2) ch.phase = 0;
        ch.reload = true;
    }
  }
  function sweepTarget(ch) {
    const delta = ch.period >> (ch.sweep & 7);
    return ch.sweep & 8 ? ch.period - delta - Number(ch === pulse1) : ch.period + delta;
  }
  function clockSweep(ch) {
    if (!ch.sweepDivider && (ch.sweep & 128) && (ch.sweep & 7) && ch.period >= 8) {
      const target = sweepTarget(ch);
      if (target >= 0 && target <= 0x7ff) ch.period = target;
    }
    if (!ch.sweepDivider || ch.sweepReload) {
      ch.sweepDivider = (ch.sweep >> 4) & 7;
      ch.sweepReload = false;
    } else ch.sweepDivider--;
  }
  function clockFrame(half) {
    for (const ch of channels) {
      const halt = ch.control & (ch === triangle ? 0x80 : 0x20);
      if (half && ch.length && !halt) ch.length--;
      if (half && (ch === pulse1 || ch === pulse2)) clockSweep(ch);
      if (ch === triangle) {
        if (ch.reload) linear = ch.control & 127;
        else if (linear) linear--;
        if (!halt) ch.reload = false;
      } else if (ch.reload || !ch.divider) {
        ch.divider = ch.control & 15;
        if (ch.reload || (!ch.decay && halt)) ch.decay = 15;
        else if (ch.decay) ch.decay--;
        ch.reload = false;
      } else ch.divider--;
    }
  }
  function tick(ch) {
    if (ch.timer-- > 0) return;
    ch.timer = ch.period;
    if (ch === noise) {
      const feedback = (shift ^ (shift >> tap)) & 1;
      shift = (shift >> 1) | (feedback << 14);
    } else if (ch !== triangle) ch.phase = (ch.phase + 1) & 7;
    else if (ch.length && linear) ch.phase = (ch.phase + 1) & 31;
  }
  function output(ch) {
    if (!ch.enabled) return 0;
    if (ch === triangle) return ch.period < 2 ? 7.5 : Math.abs(ch.phase - 15.5) - 0.5;
    if (!ch.length || (ch === noise && (shift & 1))) return 0;
    if (ch !== noise) {
      if (ch.period < 8 || sweepTarget(ch) > 0x7ff) return 0;
      if (!(DUTY[ch.control >> 6] & (1 << ch.phase))) return 0;
    }
    return ch.control & 16 ? ch.control & 15 : ch.decay;
  }
  function mixSample() {
    const pulse = output(pulse1) + output(pulse2);
    const tnd = output(triangle) / 8227 + output(noise) / 12241 + dmc / 22638;
    const sample = 95.88 / (8128 / pulse + 100) + 159.79 / (1 / tnd + 100);
    return low14k(high440(high90(sample))) * 1.8;
  }
  function runCycles(cycles) {
    const sampleRate = audio.getSampleRate();
    if (sampleRate && sampleRate !== rate) {
      rate = sampleRate;
      sampleClock = 0;
      high90 = audioFilter(rate, 90, true);
      high440 = audioFilter(rate, 440, true);
      low14k = audioFilter(rate, 14000, false);
    }
    while (cycles-- > 0) {
      if (delay && --delay === 0) {
        frameControl = pending;
        if (frameControl & 0x40) irq = false;
        cycle = 0;
        if (frameControl & 0x80) clockFrame(true);
      }
      cycle++;
      tick(triangle);
      if (!(cycle & 1)) {
        tick(pulse1);
        tick(pulse2);
        tick(noise);
      }
      if (cycle === 3729 || cycle === 11186) clockFrame(false);
      else if (cycle === 7457) clockFrame(true);
      else if (cycle === (frameControl & 0x80 ? 18641 : 14915)) {
        clockFrame(true);
        if (!(frameControl & 0xc0)) irq = true;
        cycle = 0;
      }
      if (!sampleRate) continue;
      sampleClock += rate;
      if (sampleClock >= NTSC_CPU_HZ) {
        sampleClock -= NTSC_CPU_HZ;
        audio.pushSample(mixSample());
      }
    }
  }
  return { readStatus, writeRegister, runCycles, hasIRQ: () => irq };
}

function createAudioDriver(status) {
  const buffer = new Float32Array(16384), chunkSize = 512;
  let context, initializing, gain, worklet, processor;
  let head = 0, count = 0;
  function clear() {
    head = count = 0;
    worklet?.port.postMessage({ type: "reset" });
  }
  function pushSample(value) {
    buffer[(head + count) % buffer.length] = Math.max(-1, Math.min(1, value));
    if (count < buffer.length) count++;
    else head = (head + 1) % buffer.length;
  }
  function drain(target) {
    const size = Math.min(count, target.length);
    for (let i = 0; i < size; i++) target[i] = buffer[(head + i) % buffer.length];
    head = (head + size) % buffer.length;
    count -= size;
    if (size < target.length) target.fill(0, size);
  }
  function flush(force = false) {
    while (worklet && count >= (force ? 1 : chunkSize)) {
      const samples = new Float32Array(Math.min(count, chunkSize));
      drain(samples);
      worklet.port.postMessage({ type: "samples", samples }, [samples.buffer]);
    }
  }
  async function initialize() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) {
      status("Web Audio is unavailable in this browser.", "error", "Audio Unsupported");
      return false;
    }
    context = new Audio();
    gain = context.createGain();
    gain.gain.value = 0.18;
    gain.connect(context.destination);
    if (typeof AudioWorkletNode === "function" && typeof context.audioWorklet?.addModule === "function") {
      try {
        await context.audioWorklet.addModule("/audio-output-worklet.js");
        worklet = new AudioWorkletNode(context, "nes-audio-output", {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
        });
        worklet.connect(gain);
        return true;
      } catch (error) {
        console.warn("AudioWorklet initialization failed, falling back to ScriptProcessorNode.", error);
      }
    }
    processor = context.createScriptProcessor(2048, 0, 1);
    processor.onaudioprocess = event => drain(event.outputBuffer.getChannelData(0));
    processor.connect(gain);
    return true;
  }
  async function enable() {
    try {
      if (!context) initializing ??= initialize().finally(() => { initializing = null; });
      if (initializing && !(await initializing)) return false;
      await context.resume();
      flush(true);
      status("Audio live. Boot a ROM or keep playing to hear it.", "ready", "Audio On");
      return true;
    } catch (error) {
      status(error instanceof Error ? error.message : String(error), "error", "Retry Audio");
      return false;
    }
  }
  function destroy() {
    clear();
    worklet?.port.postMessage({ type: "reset" });
    worklet?.disconnect();
    processor?.disconnect();
    gain?.disconnect();
    if (context && context.state !== "closed") void context.close().catch(() => {});
    context = initializing = worklet = processor = gain = null;
  }
  return { clear, enable, destroy, flush, pushSample, getSampleRate: () => context?.sampleRate || 0 };
}

const BUTTONS = ["a", "b", "select", "start", "up", "down", "left", "right"];
const KEYS = new Map([
  ["KeyZ", "b"], ["KeyX", "a"], ["Enter", "start"], ["ShiftLeft", "select"], ["ShiftRight", "select"],
  ["ArrowUp", "up"], ["ArrowDown", "down"], ["ArrowLeft", "left"], ["ArrowRight", "right"],
]);
export function getButtonForKeyboardCode(code) { return KEYS.get(code) ?? null; }

function createMachine(cart, context, audio) {
  const image = context.createImageData(256, 240);
  context.imageSmoothingEnabled = false;
  const ppu = createPPU(cart, image.data), apu = createAPU(audio);
  const ram = new Uint8Array(2048), shifts = [0, 0];
  let buttons = 0, strobe = 0;
  function setButton(button, pressed) {
    const index = BUTTONS.indexOf(button);
    if (index >= 0) buttons = pressed ? buttons | (1 << index) : buttons & ~(1 << index);
  }
  function read(addr) {
    addr &= 0xffff;
    if (addr < 0x2000) return ram[addr & 0x7ff];
    if (addr < 0x4000) return ppu.readRegister(addr);
    if (addr === 0x4015) return apu.readStatus();
    if (addr === 0x4016 || addr === 0x4017) {
      const port = addr & 1;
      if (strobe) return 0x40 | (port ? 0 : buttons & 1);
      const bit = shifts[port] & 1;
      shifts[port] = (shifts[port] >> 1) | 0x80;
      return 0x40 | bit;
    }
    if (addr >= 0x8000) return cart.readPrg(addr);
    return addr >= 0x6000 ? cart.readPrgRam(addr) : 0;
  }
  function write(addr, value) {
    addr &= 0xffff;
    if (addr < 0x2000) ram[addr & 0x7ff] = value;
    else if (addr < 0x4000) ppu.writeRegister(addr, value);
    else if (addr === 0x4014) {
      const page = value << 8, bytes = new Uint8Array(256);
      for (let i = 0; i < 256; i++) bytes[i] = read(page + i);
      ppu.writeOamDma(bytes);
      return 513;
    } else if (addr === 0x4016) {
      if (strobe || (value & 1)) [shifts[0], shifts[1]] = [buttons, 0];
      strobe = value & 1;
    } else if (addr <= 0x4017) apu.writeRegister(addr, value);
    else if (addr >= 0x8000) {
      cart.writePrg(addr, value);
      ppu.cachedTile = -1;
    }
    else if (addr >= 0x6000) cart.writePrgRam(addr, value);
    return 0;
  }
  const cpu = createCPU({ read, write, ppu, hasIRQ: () => cart.hasIRQ() || apu.hasIRQ() });
  function step() {
    const cycles = cpu.step();
    apu.runCycles(cycles);
    ppu.runCycles(cycles * 3);
  }
  return {
    cpu, ppu, read, write, step, setButton,
    release() { buttons = 0; },
    present() { context.putImageData(image, 0, 0); },
    runFrame() {
      ppu.frameReady = false;
      while (!ppu.frameReady) step();
    },
  };
}

function snapshot({ cpu, ppu, read }, paused, { length = 128, startAddress = 0 } = {}) {
  // Never peek at I/O registers. Reads there can clear interrupts or shift the controller.
  function peek(addr) {
    addr &= 0xffff;
    return addr >= 0x2000 && addr < 0x6000 ? null : read(addr);
  }
  function hex(value, width) {
    return "$" + (value == null ? "?".repeat(width) : value.toString(16).toUpperCase().padStart(width, "0"));
  }
  function decode(address, isCurrent = false) {
    const opcode = peek(address);
    const { name, mode = "unknown", length = 1, cycles = 0, pageCycle = false } = OPCODES[opcode] ?? {};
    const bytes = [opcode];
    for (let i = 1; i < length; i++) bytes.push(peek(address + i));
    let operand = bytes[1] ?? null;
    if (length === 3) operand = operand == null || bytes[2] == null ? null : operand | (bytes[2] << 8);
    const target = operand === null ? null : resolveOperand(mode, operand, address + length, cpu, peek);
    const jump = name === "JMP" || name === "JSR" || mode === "relative";
    const branchTarget = jump ? target : null;
    const effectiveAddress = jump || mode === "immediate" ? null : target;
    let resolvedValue = effectiveAddress === null ? null : peek(effectiveAddress);
    const literal = hex(operand, length === 3 ? 4 : 2);
    let operandText = "";
    switch (mode) {
      case "unknown": operandText = opcode == null ? "" : hex(opcode, 2); break;
      case "accumulator": operandText = "A"; resolvedValue = cpu.a; break;
      case "immediate": operandText = "#" + literal; resolvedValue = operand; break;
      case "relative": operandText = hex(branchTarget, 4); break;
      case "indirect": operandText = `(${literal})`; break;
      case "indexedIndirect": operandText = `(${literal},X)`; break;
      case "indirectIndexed": operandText = `(${literal}),Y`; break;
      case "implied": break;
      default: operandText = literal + (mode.endsWith("X") ? ",X" : mode.endsWith("Y") ? ",Y" : "");
    }
    return {
      address, baseCycles: cycles, branchTarget, bytes, effectiveAddress, isCurrent, length,
      mnemonic: name ?? (opcode == null ? "???" : ".db"),
      mode, opcode, operandText, pageCrossCyclePossible: pageCycle, resolvedValue,
    };
  }
  const { a, p, pc, s, stallCycles, x, y } = cpu;
  const { cycle, frameReady, scanline, status } = ppu;
  const flags = [..."NVUBDIZC"].map((label, i) => ({ label, enabled: Boolean(p & (128 >> i)) }));
  const instruction = decode(pc, true);
  function range(start, end, limit) {
    const entries = [];
    while (start < end && entries.length < limit) {
      const entry = decode(start);
      entries.push(entry);
      start += entry.length;
    }
    return entries;
  }
  const before = range(Math.max(0, pc - 64), pc, 64).slice(-8);
  const after = range(pc + instruction.length, 0x10000, 12);
  length = Math.min(256, Math.max(16, length | 0));
  startAddress &= 0xffff;
  const bytes = Array.from({ length }, (_, i) => peek(startAddress + i));
  return {
    disassembly: { currentAddress: pc, entries: [...before, decode(pc, true), ...after] },
    instruction, memory: { bytes, length, startAddress }, paused,
    cpu: { a, flags, p, pc, s, stallCycles, x, y },
    ppu: { cycle, frameReady, scanline, status },
  };
}

export function createNesEmulator({ canvas, onAudioStatus = () => {}, onRuntimeError = () => {} }) {
  if (!canvas) throw new Error("A canvas element is required to initialize the emulator.");
  const context = canvas.getContext("2d"), audio = createAudioDriver(onAudioStatus);
  let machine = null, frameHandle = 0, paused = false;
  function drawPlaceholder() {
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  function stop() {
    if (frameHandle) cancelAnimationFrame(frameHandle);
    frameHandle = 0;
    machine = null;
    paused = false;
    audio.clear();
  }
  function fail(error, notify = true) {
    const failure = error instanceof Error ? error : new Error(String(error));
    console.error(failure);
    stop();
    drawPlaceholder();
    if (notify) onRuntimeError(failure);
    return failure;
  }
  function start(nes) {
    stop();
    machine = nes;
    nes.present();
    const duration = 1000 / 60;
    let previous = performance.now(), lag = 0;
    function frame(now) {
      if (machine !== nes) return;
      try {
        lag = paused ? 0 : lag + Math.min(100, now - previous);
        previous = now;
        for (let i = 0; lag >= duration && i < 5; i++) {
          nes.runFrame();
          lag -= duration;
        }
        if (lag >= duration) lag %= duration; // Discard excess after five catch-up frames.
        nes.present();
        audio.flush();
        frameHandle = requestAnimationFrame(frame);
      } catch (error) { fail(error); }
    }
    frameHandle = requestAnimationFrame(frame);
  }
  function setButton(button, pressed) {
    const nes = machine;
    if (!nes) return false;
    void audio.enable();
    nes.setButton(button, pressed);
    return true;
  }
  function setPaused(value) {
    if (!machine) return false;
    paused = value;
    if (paused) machine.release();
    return true;
  }
  function isDebugWritableAddress(addr) {
    addr &= 0xffff;
    return addr < 0x2000 || (addr >= 0x6000 && addr < 0x8000);
  }
  drawPlaceholder();
  return {
    drawPlaceholder, stop, setButton, isDebugWritableAddress, enableAudio: audio.enable,
    hasActiveRom: () => machine !== null, isPaused: () => paused,
    pause: () => setPaused(true), resume: () => setPaused(false),
    releaseAllButtons: () => machine?.release(),
    destroy() { stop(); audio.destroy(); },
    loadRomBytes(bytes) {
      try {
        start(createMachine(loadCartridge(bytes), context, audio));
        canvas.focus({ preventScroll: true });
      } catch (error) { throw fail(error, false); }
    },
    setButtonByCode(code, pressed) {
      const button = getButtonForKeyboardCode(code);
      return button ? setButton(button, pressed) : false;
    },
    getDebugSnapshot: options => machine && snapshot(machine, paused, options),
    setDebugByte(addr, value) {
      if (!machine || !isDebugWritableAddress(addr)) return false;
      machine.write(addr, value & 255);
      return true;
    },
    stepInstruction() {
      if (!machine) return null;
      paused = true;
      try {
        machine.step();
        machine.present();
        return snapshot(machine, paused);
      } catch (error) {
        fail(error);
        return null;
      }
    },
  };
}
