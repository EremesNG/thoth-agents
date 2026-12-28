import { rectangle } from './syntax.mjs';

const errors = new Set([
  '#REF!',
  '#DIV/0!',
  '#NUM!',
  '#VALUE!',
  '#NAME?',
  '#PARSE!',
  '#CYCLE!',
]);
function error(x) {
  return errors.has(x);
}
function finite(x) {
  return Number.isFinite(x) ? x : '#NUM!';
}
function numeric(x) {
  if (error(x)) return x;
  if (typeof x === 'string') return '#VALUE!';
  return Number(x);
}
function truth(x) {
  const v = numeric(x);
  return error(v) ? v : Boolean(v);
}
function text(x) {
  if (x === null) return '';
  if (typeof x === 'boolean') return x ? 'TRUE' : 'FALSE';
  return String(x);
}
function compare(op, a, b) {
  a ??= 0;
  b ??= 0;
  if (typeof a !== typeof b) return '#VALUE!';
  switch (op) {
    case '=':
      return a === b;
    case '<>':
      return a !== b;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '>=':
      return a >= b;
  }
}
function arithmetic(op, left, right) {
  switch (op) {
    case '+':
      return finite(left + right);
    case '-':
      return finite(left - right);
    case '*':
      return finite(left * right);
    case '/':
      return right === 0 ? '#DIV/0!' : finite(left / right);
    case '^':
      return finite(left ** right);
  }
}
function binary({ op, left, right }, visit) {
  const math = '+-*/^'.includes(op);
  const a = math ? numeric(visit(left)) : visit(left);
  if (error(a)) return a;
  const b = math ? numeric(visit(right)) : visit(right);
  if (error(b)) return b;
  if (math) return arithmetic(op, a, b);
  if (op === '&') return text(a) + text(b);
  return compare(op, a, b);
}

function* flatten(args, visit, read) {
  for (const arg of args) {
    if (arg.kind !== 'range') {
      yield visit(arg);
    } else if (!arg.from || !arg.to) {
      yield '#REF!';
    } else {
      for (const key of rectangle(arg.from, arg.to)) {
        yield read(key);
      }
    }
  }
}
function aggregate(name, items) {
  let total = 0;
  let count = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const value of items) {
    if (error(value)) return value;
    if (typeof value !== 'number') continue;
    total += value;
    count++;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  switch (name) {
    case 'SUM':
      return finite(total);
    case 'COUNT':
      return count;
    case 'MIN':
      return count ? min : 0;
    case 'MAX':
      return count ? max : 0;
    case 'AVG':
      return count ? finite(total / count) : '#DIV/0!';
  }
}

function round(args, visit) {
  if (args.length !== 2) return '#VALUE!';
  const value = numeric(visit(args[0]));
  if (error(value)) return value;
  const places = numeric(visit(args[1]));
  if (error(places)) return places;
  if (!Number.isInteger(places) || places < 0 || places > 6) return '#NUM!';
  const factor = 10 ** places;
  return finite(
    (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor,
  );
}
function conjunction(name, args, visit) {
  if (!args.length) return '#VALUE!';
  const stop = name === 'OR';
  for (const arg of args) {
    const v = truth(visit(arg));
    if (error(v)) return v;
    if (v === stop) return stop;
  }
  return !stop;
}
function call({ name, args }, visit, read) {
  switch (name) {
    case 'SUM':
    case 'COUNT':
    case 'MIN':
    case 'MAX':
    case 'AVG':
      return aggregate(name, flatten(args, visit, read));
    case 'IF': {
      if (args.length !== 3) return '#VALUE!';
      const test = truth(visit(args[0]));
      if (error(test)) return test;
      return visit(args[test ? 1 : 2]);
    }
    case 'IFERROR': {
      if (args.length !== 2) return '#VALUE!';
      const value = visit(args[0]);
      return error(value) ? visit(args[1]) : value;
    }
    case 'AND':
    case 'OR':
      return conjunction(name, args, visit);
    case 'NOT': {
      if (args.length !== 1) return '#VALUE!';
      const v = truth(visit(args[0]));
      return error(v) ? v : !v;
    }
    case 'ROUND':
      return round(args, visit);
    default:
      return '#NAME?';
  }
}
export function evaluate(tree, read) {
  function visit(node) {
    switch (node.kind) {
      case 'literal':
        return typeof node.value === 'number' ? finite(node.value) : node.value;
      case 'cell':
        return node.from ? read(node.from) : '#REF!';
      case 'range':
        return '#VALUE!';
      case 'binary':
        return binary(node, visit);
      case 'unary': {
        const value = numeric(visit(node.arg));
        if (error(value)) return value;
        return node.op === '-' ? -value : value;
      }
      case 'call':
        return call(node, visit, read);
    }
  }
  return visit(tree);
}
