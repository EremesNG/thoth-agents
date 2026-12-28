const coordinate = /^(\$?)([a-z])(\$?)(\d+)$/i;

function components(text) {
  const bits = coordinate.exec(text);
  if (!bits || bits[4].startsWith('0') || +bits[4] > 99) return null;
  return {
    col: bits[2].toUpperCase().charCodeAt(0) - 65,
    row: Number(bits[4]),
    colPin: bits[1],
    rowPin: bits[3],
  };
}
export function address(text) {
  const cell = components(text);
  if (!cell || cell.colPin || cell.rowPin)
    throw new RangeError('Invalid address');
  return name(cell.col, cell.row);
}
export function name(col, row) {
  if (col < 0 || col >= 26 || row < 1 || row > 99)
    throw new RangeError('Off grid');
  return String.fromCharCode(col + 65) + row;
}
export function point(text) {
  const { col, row } = components(text);
  return [col, row];
}
export function compare(a, b) {
  const left = point(a);
  const right = point(b);
  return left[1] - right[1] || left[0] - right[0];
}
export function rectangle(first, last) {
  const [x, y] = point(first);
  const [u, v] = point(last);
  const cells = [];
  for (let row = Math.min(y, v); row <= Math.max(y, v); row++) {
    for (let col = Math.min(x, u); col <= Math.max(x, u); col++) {
      cells.push(name(col, row));
    }
  }
  return cells;
}

const token =
  /\s+|"(?:[^"]|"")*"|#REF!|\$?[a-z]\$?\d+|\d+(?:\.\d+)?|[a-z]+|<>|<=|>=|[()+*/^&=,:<>-]/iy;

function lex(text) {
  const parts = [];
  let i = 1;
  while (i < text.length) {
    token.lastIndex = i;
    const m = token.exec(text);
    if (!m) throw new SyntaxError('Bad character');
    i += m[0].length;
    if (!m[0].trim()) continue;
    parts.push(m[0]);
  }
  return parts;
}

export function translate(formula, dx, dy) {
  if (typeof formula !== 'string' || !formula.startsWith('=')) return formula;
  return formula.replace(/"(?:[^"]|"")*"|\$?[a-z]\$?\d+/gi, (raw) => {
    if (raw.startsWith('"')) return raw;
    const cell = components(raw);
    if (!cell) return '#REF!';
    const { col, row, colPin, rowPin } = cell;
    const x = col + (colPin ? 0 : dx);
    const y = row + (rowPin ? 0 : dy);
    if (x < 0 || x >= 26 || y < 1 || y > 99) return '#REF!';
    return colPin + String.fromCharCode(65 + x) + rowPin + y;
  });
}

const precedence = new Map([
  ['=', 1],
  ['<>', 1],
  ['<', 1],
  ['>', 1],
  ['<=', 1],
  ['>=', 1],
  ['&', 2],
  ['+', 3],
  ['-', 3],
  ['*', 4],
  ['/', 4],
  ['^', 6],
]);

function reference(text) {
  if (text?.toUpperCase() === '#REF!') return null;
  if (!coordinate.test(text)) throw new SyntaxError('Expected cell');
  const c = components(text);
  return c ? name(c.col, c.row) : null;
}

export function parse(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('='))
    return { kind: 'literal', value: raw };
  const tokens = lex(raw);
  let index = 0;
  const peek = () => tokens[index];
  const next = () => tokens[index++];
  const expect = (t) => {
    if (next() !== t) throw new SyntaxError(`Missing ${t}`);
  };
  function primary() {
    const item = next();
    if (!item) throw new SyntaxError('Missing expression');
    if (item === '(') {
      const inside = expression(1);
      expect(')');
      return inside;
    }
    if (item === '+' || item === '-')
      return { kind: 'unary', op: item, arg: expression(5) };
    if (item.startsWith('"'))
      return {
        kind: 'literal',
        value: item.slice(1, -1).replaceAll('""', '"'),
      };
    if (/^\d/.test(item)) return { kind: 'literal', value: Number(item) };
    const upper = item.toUpperCase();
    if (coordinate.test(item) || upper === '#REF!') {
      const from = reference(item);
      if (peek() !== ':') return { kind: 'cell', from };
      next();
      const to = reference(next());
      return { kind: 'range', from, to };
    }
    if (upper === 'TRUE' || upper === 'FALSE')
      return { kind: 'literal', value: upper === 'TRUE' };
    if (!/^[A-Z]+$/.test(upper)) throw new SyntaxError('Bad operand');
    expect('(');
    const args = [];
    if (peek() !== ')') {
      args.push(expression(1));
      while (peek() === ',') {
        next();
        args.push(expression(1));
      }
    }
    expect(')');
    return { kind: 'call', name: upper, args };
  }
  function expression(min) {
    let left = primary();
    while (precedence.get(peek()) >= min) {
      const op = next();
      const right = expression(precedence.get(op) + (op === '^' ? 0 : 1));
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }
  const tree = expression(1);
  if (index !== tokens.length) throw new SyntaxError('Trailing input');
  return tree;
}

export function dependencies(raw) {
  const found = new Set();
  function visit(node) {
    switch (node.kind) {
      case 'cell':
        if (node.from) found.add(node.from);
        break;
      case 'range':
        if (node.from && node.to)
          for (const key of rectangle(node.from, node.to)) found.add(key);
        break;
      case 'unary':
        visit(node.arg);
        break;
      case 'binary':
        visit(node.left);
        visit(node.right);
        break;
      case 'call':
        node.args.forEach(visit);
    }
  }
  try {
    visit(parse(raw));
  } catch {
    return [];
  }
  return [...found].sort(compare);
}
