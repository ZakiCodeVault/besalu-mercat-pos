/**
 * qr.js — Códigos QR para las etiquetas (sin librerías).
 *
 *  - QR.codificar(texto): genera el QR de un enlace o texto (modo byte,
 *    corrección M, versiones 1 a 10: hasta ~210 caracteres).
 *  - QR.desdeImagen(archivo): toma la imagen de un QR ya hecho (captura o
 *    archivo nítido, no una foto torcida) y saca su cuadrícula exacta.
 *
 * Los dos devuelven una matriz de módulos (true = negro) que las etiquetas
 * dibujan con puntos enteros de la impresora, para que el celular lo lea.
 * Algoritmo según ISO/IEC 18004 (Reed-Solomon en GF(256), máscaras y su
 * penalización, formato e información de versión).
 */
const QR = (() => {
  // Versión: [palabras en total, de corrección por bloque, bloques] para el nivel M
  const VERSIONES = [null, [26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4], [196, 18, 4], [242, 22, 4], [292, 22, 5], [346, 26, 5]];
  const ALINEACION = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const NIVEL_M = 0;   // bits de formato: L=1, M=0, Q=3, H=2

  function mul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function divisor(grado) {
    const r = new Array(grado).fill(0); r[grado - 1] = 1;
    let raiz = 1;
    for (let i = 0; i < grado; i++) {
      for (let j = 0; j < r.length; j++) { r[j] = mul(r[j], raiz); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      raiz = mul(raiz, 0x02);
    }
    return r;
  }
  function residuo(datos, div) {
    const r = div.map(() => 0);
    for (const b of datos) {
      const f = b ^ r.shift(); r.push(0);
      div.forEach((c, i) => { r[i] ^= mul(c, f); });
    }
    return r;
  }

  function codificar(texto) {
    const bytes = Array.from(new TextEncoder().encode(String(texto)));
    if (!bytes.length) throw new Error('Escriba el enlace o el texto del QR');
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const [total, ec, bloques] = VERSIONES[v];
      const capacidad = (total - ec * bloques) * 8;
      if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= capacidad) { version = v; break; }
    }
    if (!version) throw new Error('El texto del QR es demasiado largo (máximo unos 210 caracteres)');
    const [total, ecPorBloque, numBloques] = VERSIONES[version];
    const capacidadDatos = total - ecPorBloque * numBloques;

    // Bits: modo byte (0100), largo, datos, terminador y relleno
    const bits = [];
    const poner = (valor, n) => { for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1); };
    poner(4, 4); poner(bytes.length, version < 10 ? 8 : 16);
    for (const b of bytes) poner(b, 8);
    poner(0, Math.min(4, capacidadDatos * 8 - bits.length));
    poner(0, (8 - bits.length % 8) % 8);
    for (let relleno = 0xec; bits.length < capacidadDatos * 8; relleno ^= 0xec ^ 0x11) poner(relleno, 8);
    const datos = [];
    for (let i = 0; i < bits.length; i += 8) datos.push(parseInt(bits.slice(i, i + 8).join(''), 2));

    // Bloques con su corrección y entrelazado
    const cortos = numBloques - total % numBloques;
    const largoCorto = Math.floor(total / numBloques);
    const div = divisor(ecPorBloque);
    const bloques = [];
    for (let i = 0, k = 0; i < numBloques; i++) {
      const d = datos.slice(k, k += largoCorto - ecPorBloque + (i < cortos ? 0 : 1));
      const ec = residuo(d, div);
      if (i < cortos) d.push(0);
      bloques.push(d.concat(ec));
    }
    const palabras = [];
    for (let i = 0; i < bloques[0].length; i++) {
      bloques.forEach((b, j) => { if (i !== largoCorto - ecPorBloque || j >= cortos) palabras.push(b[i]); });
    }

    // Patrones fijos
    const n = version * 4 + 17;
    const m = Array.from({ length: n }, () => new Array(n).fill(false));
    const fijo = Array.from({ length: n }, () => new Array(n).fill(false));
    const set = (x, y, negro) => { m[y][x] = negro; fijo[y][x] = true; };
    for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const buscador = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, dist !== 2 && dist !== 4);
      }
    };
    buscador(3, 3); buscador(n - 4, 3); buscador(3, n - 4);
    const pos = ALINEACION[version];
    for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    const formato = (mascara) => {
      const d = (NIVEL_M << 3) | mascara;
      let r = d;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412;
      const bit = (i) => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
      set(8, n - 8, true);
    };
    formato(0);   // reserva su lugar
    if (version >= 7) {
      let r = version;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const b = (version << 12) | r;
      for (let i = 0; i < 18; i++) { const negro = ((b >>> i) & 1) === 1; const a = n - 11 + (i % 3), c = Math.floor(i / 3); set(a, c, negro); set(c, a, negro); }
    }

    // Datos en zigzag
    let i = 0;
    for (let derecha = n - 1; derecha >= 1; derecha -= 2) {
      if (derecha === 6) derecha = 5;
      for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) {
        const x = derecha - j, arriba = ((derecha + 1) & 2) === 0, y = arriba ? n - 1 - v : v;
        if (!fijo[y][x] && i < palabras.length * 8) { m[y][x] = ((palabras[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
      }
    }

    // La máscara con menos penalización (más fácil de leer)
    const condiciones = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
      (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
    const aplicar = (k) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fijo[y][x] && condiciones[k](x, y)) m[y][x] = !m[y][x]; };
    let mejor = 0, menor = Infinity;
    for (let k = 0; k < 8; k++) {
      aplicar(k); formato(k);
      const p = penalizacion(m);
      if (p < menor) { menor = p; mejor = k; }
      aplicar(k);
    }
    aplicar(mejor); formato(mejor);
    return m;
  }

  function penalizacion(m) {
    const n = m.length;
    let p = 0, negros = 0;
    const filas = (leer) => {
      for (let a = 0; a < n; a++) {
        let corrida = 1;
        const linea = [];
        for (let b = 0; b < n; b++) linea.push(leer(a, b));
        for (let b = 1; b <= n; b++) {
          if (b < n && linea[b] === linea[b - 1]) { corrida++; continue; }
          if (corrida >= 5) p += 3 + (corrida - 5);
          corrida = 1;
        }
        const s = linea.map((v) => (v ? 1 : 0)).join('');
        for (const patron of ['10111010000', '00001011101']) { let k = s.indexOf(patron); while (k >= 0) { p += 40; k = s.indexOf(patron, k + 1); } }
      }
    };
    filas((a, b) => m[a][b]); filas((a, b) => m[b][a]);
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3;
    }
    for (const fila of m) for (const v of fila) if (v) negros++;
    return p + Math.floor(Math.abs(negros * 20 - n * n * 10) / (n * n)) * 10;
  }

  /**
   * Cuadrícula de un QR a partir de su imagen (nítida y derecha): busca los
   * bordes, mide un módulo con el buscador de arriba a la izquierda y lee el
   * centro de cada módulo. Revisa que estén los tres buscadores.
   */
  async function desdeImagen(archivo) {
    const url = URL.createObjectURL(archivo);
    try {
      const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error('No se pudo leer la imagen')); i.src = url; });
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const negro = (px, py) => { const i = (py * c.width + px) * 4; return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 128; };
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) if (negro(px, py)) { if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
      if (x1 < 0) throw new Error('La imagen está en blanco');
      // El borde de arriba del buscador mide 7 módulos
      const fy = y0 + 1;
      let corrida = 0;
      while (x0 + corrida <= x1 && negro(x0 + corrida, fy)) corrida++;
      const modulo = corrida / 7;
      if (modulo < 1) throw new Error('No se reconoce un QR en la imagen');
      let n = Math.round((x1 - x0 + 1) / modulo);
      n = Math.round((n - 17) / 4) * 4 + 17;
      if (n < 21 || n > 177) throw new Error('No se reconoce un QR en la imagen');
      const paso = (x1 - x0 + 1) / n, pasoY = (y1 - y0 + 1) / n;
      if (Math.abs(paso - pasoY) / paso > 0.06) throw new Error('El QR se ve torcido o recortado: use una imagen derecha y completa');
      const m = Array.from({ length: n }, (_, fila) => Array.from({ length: n }, (_, col) => negro(Math.floor(x0 + (col + 0.5) * paso), Math.floor(y0 + (fila + 0.5) * pasoY))));
      const esBuscador = (cx, cy) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const dist = Math.max(Math.abs(dx), Math.abs(dy)); if (m[cy + dy][cx + dx] !== (dist !== 2)) return false; } return true; };
      if (!esBuscador(3, 3) || !esBuscador(n - 4, 3) || !esBuscador(3, n - 4)) throw new Error('No se reconoce el QR: use una imagen nítida (no una foto)');
      return m;
    } finally { URL.revokeObjectURL(url); }
  }

  /** Para guardarlo: una cadena de 0 y 1 por fila. */
  const aTexto = (m) => m.map((f) => f.map((v) => (v ? '1' : '0')).join('')).join('\n');
  const deTexto = (t) => String(t || '').split('\n').filter(Boolean).map((f) => f.split('').map((c) => c === '1'));

  return { codificar, desdeImagen, aTexto, deTexto, penalizacion };
})();
