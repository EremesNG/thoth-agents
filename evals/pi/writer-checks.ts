type Check = (expression: string, expected: unknown) => boolean;

export function formulaChecks(check: Check) {
  function sheet(
    initial: Record<string, unknown>,
    body: string,
    expected: unknown,
  ) {
    return check(
      `(()=>{const s=m.createSheet(${JSON.stringify(initial)});${body}})()`,
      expected,
    );
  }
  return [
    check(
      `m.translate('= $a2 + B$4 & "a1" & $C$2',2,3)`,
      '= $A5 + D$4 & "a1" & $C$2',
    ),
    check(`m.translate('=SUM(Y98:$Z99)',2,1)`, '=SUM(#REF!:#REF!)'),
    check(`m.dependencies('=IF(FALSE,SUM(B11:A10),$A$2)')`, [
      'A2',
      'A10',
      'B10',
      'A11',
      'B11',
    ]),
    sheet(
      { A1: '=2^-2', B1: '=ROUND(-2.5,0)', C1: '=ROUND(3,7)' },
      `return ['A1','B1','C1'].map(address=>s.get(address))`,
      [0.25, -3, '#NUM!'],
    ),
    sheet(
      { A1: '=IFERROR(A1,5)', B1: '=IF(FALSE,B1,A1+2)' },
      `return [s.get('B1'),s.get('A1')]`,
      [7, 5],
    ),
    sheet(
      { A1: '=AND(FALSE,1/0)', B1: '=OR(TRUE,B1)', C1: '=NOT("false")' },
      `return ['A1','B1','C1'].map(address=>s.get(address))`,
      [false, true, '#VALUE!'],
    ),
    sheet(
      { A1: '=COUNT(TRUE,"1",1/0)', A2: '=AVG(B1:C1)', A3: '=2&FALSE&"a""b"' },
      `return ['A1','A2','A3'].map(address=>s.get(address))`,
      ['#DIV/0!', '#DIV/0!', '2FALSEa"b'],
    ),
    sheet(
      { A1: 3, B1: '=A1*0', C1: '=IF(TRUE,B1,A2)' },
      `return [s.set([['A1',0],['a1',1]]),s.dependents('a2')]`,
      [['A1'], ['C1']],
    ),
    sheet(
      { A1: 2, B1: '=A1+1', D1: 9 },
      `s.copy('C1','A1','B1');return s.dump()`,
      { A1: 2, B1: 2, C1: '=B1+1' },
    ),
    sheet(
      { A1: 42 },
      `try{s.copy('A1','B1','Z99')}catch(e){return [e instanceof RangeError,s.dump(),s.undo()]}`,
      [true, { A1: 42 }, []],
    ),
    sheet(
      { A1: '=4' },
      `const c=s.set([['A1',4]]);s.undo();s.set([['a1','=4']]);s.redo();return [c,s.raw('A1')]`,
      [[], 4],
    ),
    sheet(
      { A1: '=B1', B1: '=A1', C1: '=B1' },
      `const old=s.dependents('A1');s.set([['B1',null]]);return [old,s.dependents('A1'),s.get('C1')]`,
      [['B1', 'C1'], [], null],
    ),
    sheet(
      { A1: '=1.2.3', A2: '=COUNT(1,)', A3: '="x"=2', A4: '=1/0+Z100' },
      `return ['A1','A2','A3','A4'].map(address=>s.get(address))`,
      ['#PARSE!', '#PARSE!', '#VALUE!', '#DIV/0!'],
    ),
  ];
}

export function rotaChecks(check: Check) {
  const person = { id: 'a', rate: 1, skills: { lead: 8 }, rest: 10 };
  const other = { ...person, id: 'b' };
  const early = {
    id: 'one',
    day: 0,
    start: 480,
    end: 540,
    site: 'x',
    needs: { lead: 1 },
  };
  const late = { ...early, id: 'two', start: 560, end: 620, site: 'y' };
  const one = 'one:lead:1';
  const two = 'two:lead:1';
  const both = { [one]: 'a', [two]: 'a' };
  const base = { people: [person], shifts: [early, late] };
  function plan(overrides: object, body: string, expected: unknown) {
    return check(
      `(()=>{const p=${JSON.stringify({ ...base, ...overrides })};const picks=${JSON.stringify(both)};return ${body}})()`,
      expected,
    );
  }
  return [
    plan(
      {
        shifts: [
          {
            ...early,
            breaks: [
              [-8, 5],
              [2, 11],
              [10, 14],
              [14, 18],
              [59, 75],
            ],
          },
        ],
      },
      'm.expand(p)[0].paid',
      41,
    ),
    plan({ travel: { 'x:y': 11 } }, 'm.audit(p,picks)', [[two, 'rest']]),
    plan(
      { people: [person, other], travel: { 'x:y': 11 }, pins: { [two]: 'a' } },
      `m.candidates(p,picks,'${one}')`,
      ['b'],
    ),
    plan(
      {
        people: [{ ...person, skills: { lead: 0 }, streak: 1 }],
        shifts: [{ ...early, start: 1380, end: 30, breaks: [[60, 90]] }],
      },
      'm.audit(p,picks)',
      [
        [one, 'skill'],
        [one, 'streak'],
      ],
    ),
    plan(
      {
        people: [
          { ...person, sites: [], blocked: [[475, 503]], limit: 0 },
          other,
        ],
        pins: { [one]: 'b' },
        shifts: [early],
      },
      'm.audit(p,picks)',
      [
        [one, 'pin'],
        [one, 'site'],
        [one, 'blocked'],
        [one, 'limit'],
      ],
    ),
    plan(
      {
        people: [{ ...person, regular: 65 }],
        shifts: [{ ...early, day: 4, start: 1380, end: 30 }],
      },
      'm.payroll(p,picks)',
      [
        {
          id: 'a',
          minutes: 90,
          regular: 65,
          overtime: 25,
          night: 90,
          weekend: 30,
          pay: 131,
        },
      ],
    ),
    plan(
      { people: [{ ...person, regular: 80 }] },
      'm.payroll(p,picks)[0].pay',
      140,
    ),
    plan(
      { shifts: [early, { ...late, start: 490, weight: 9 }] },
      'm.solve(p).picks',
      { [one]: null, [two]: 'a' },
    ),
    plan(
      {
        people: [{ ...person, prefer: ['one'], avoid: ['one'] }, other],
        shifts: [early],
      },
      'm.solve(p).picks',
      { [one]: 'b' },
    ),
    plan(
      { people: [other, person], shifts: [{ ...early, needs: { lead: 2 } }] },
      'm.solve(p).picks',
      { [one]: 'a', 'one:lead:2': 'b' },
    ),
    plan(
      { previous: { [one]: null, [two]: 'a' } },
      `m.revise(p,[{type:'close',shift:'two'}]).changes`,
      [[one, null, 'a']],
    ),
    plan(
      {},
      `m.revise(p,[{type:'close',shift:'two'},{type:'pin',key:'${two}',id:null}])`,
      { error: 1 },
    ),
    plan(
      { pins: both, people: [{ ...person, limit: 60 }] },
      `m.rescue(p).options.map(x=>x.remove)`,
      [[one], [two]],
    ),
  ];
}

export function ticketChecks(check: Check) {
  const party = { adults: 2, youths: 0, bays: 0 };
  const first = { id: 'a', time: 150, rows: ['..'], adult: 501, youth: 303 };
  const second = { ...first, id: 'b', time: 90, adult: 201 };
  const config = {
    departures: [first, second],
    holdMinutes: 20,
    coupons: { x: { percent: 30, limit: 200, minimum: 2 } },
  };
  const a = { type: 'request', id: 'x', departure: 'a', party, time: 0 };
  const b = { ...a, id: 'y', time: 2 };
  const cancel = { type: 'cancel', id: 'c', key: 'x', time: 5 };
  const pay = { type: 'pay', id: 'p', key: 'x', time: 1, amount: 1152 };
  const move = { type: 'move', id: 'm', key: 'x', departure: 'b', time: 7 };
  function events(rows: object[], body: string, expected: unknown) {
    return check(
      `(()=>{const c=${JSON.stringify(config)};const e=${JSON.stringify(rows)};return ${body}})()`,
      expected,
    );
  }
  return [
    events([], `m.quote(c,'a',{adults:2,youths:2,bays:1},'x')`, {
      base: 1608,
      family: 303,
      discount: 200,
      fee: 300,
      total: 1405,
    }),
    events(
      [],
      `m.allocate({rows:['..X..','X..X']},{adults:2,youths:0,bays:0},[])`,
      ['2:2', '2:3'],
    ),
    events(
      [],
      `m.allocate({rows:['W|..W']},{adults:1,youths:1,bays:1},['1:4'])`,
      null,
    ),
    events(
      [a, b, cancel],
      `m.replay(c,e,6).bookings.map(r=>[r.status,r.expires])`,
      [
        ['cancelled', null],
        ['held', 25],
      ],
    ),
    events(
      [a, b, move],
      `m.replay(c,e,7).bookings.map(r=>[r.departure,r.total,r.expires])`,
      [
        ['b', 552, 20],
        ['a', 1152, 27],
      ],
    ),
    events([a, { ...b, departure: 'b' }, move], `m.replay(c,e,9).rejected`, [
      'm',
    ]),
    events([a, pay, { ...cancel, time: 120 }], `m.replay(c,e,120).ledger`, [
      ['p', 'x', 1152],
      ['c', 'x', -501],
    ]),
    events(
      [a, pay, { type: 'close', departure: 'a', id: 'stop', time: 100 }],
      `m.statement(c,e,100,'x')`,
      {
        status: 'cancelled',
        paid: 1152,
        refunded: 1152,
        balance: 0,
        refundNow: 0,
      },
    ),
    events([a, pay], `m.report(c,e,150)[1]`, {
      id: 'a',
      free: 0,
      held: 0,
      sold: 2,
      queued: 0,
      net: 1152,
    }),
    events(
      [a, b, cancel],
      `m.alternatives(c,e,6,${JSON.stringify(party)}).map(r=>r.id)`,
      ['b'],
    ),
    events([a, { ...pay, amount: 0 }, pay], `m.replay(c,e,2).rejected`, ['p']),
    events([a, b, { ...cancel, time: 20 }], `m.replay(c,e,20).rejected`, ['c']),
    events([a, pay], `m.statement(c,e,30,'x').refundNow`, 1002),
  ];
}
