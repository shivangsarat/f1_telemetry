const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateRaceView } = require('../dist/calculations/raceCalculations');
const { LiveSessionEngine } = require('../dist/services/liveSessionEngine');
const { BroadcastSyncHub } = require('../dist/websocket/BroadcastSyncHub');
const date = (minute, second = 0) => new Date(Date.UTC(2026, 11, 5, 14, minute, second)).toISOString();
const drivers = [
 { driver_number: 6, full_name: 'Isack Hadjar', name_acronym: 'HAD' },
 { driver_number: 44, full_name: 'Lewis Hamilton', name_acronym: 'HAM' },
 { driver_number: 12, full_name: 'Kimi Antonelli', name_acronym: 'ANT' }
];
const phase = (n, minute) => ({ date: date(minute), qualifying_phase: n, category: 'SessionStatus', message: 'SESSION STARTED' });
const lap = (driver, number, minute, duration) => ({ driver_number: driver, lap_number: number, date_start: date(minute), lap_duration: duration });
const input = () => ({
 sessionInfo: { session_key: 123, year: 2026, session_name: 'Qualifying', date_start: date(0), date_end: date(59) },
 sessionFinished: false, drivers,
 raceControl: [phase(1, 0), phase(2, 25), { date: date(32), qualifying_phase: 2, flag: 'RED' }],
 laps: [lap(6,1,1,84.544), lap(44,1,2,85.0), lap(12,1,3,84.94), lap(44,2,26,84.578), lap(6,2,27,85.1)],
 positions: [ {driver_number:44,position:1,date:date(30)}, {driver_number:6,position:2,date:date(30)}, {driver_number:12,position:3,date:date(30)} ],
 championshipDrivers: [{driver_number:12,points_start:400},{driver_number:44,points_start:350},{driver_number:6,points_start:250}],
 remainingChampionshipPoints:25
});
test('already clinched title appears in unfinished qualifying and includes trophy/year', () => {
 const r=calculateRaceView(input());
 assert.deepEqual(r.results.find(d=>d.driver_number===12).champion_status,{titles:1,years:[2026],defending:false,clinched:true});
});
test('missing remaining points and a catchable lead do not award a title', () => {
 for (const remaining of [null,undefined,NaN,50,100]) {
  const r=calculateRaceView({...input(),remainingChampionshipPoints:remaining});
  assert.ok(r.results.every(d=>!d.champion_status.clinched));
 }
});
test('ongoing race includes current race points in points still available',()=>{
 const args={...input(),sessionInfo:{year:2026,session_name:'Race'},remainingChampionshipPoints:25};
 assert.ok(calculateRaceView(args).results.every(d=>!d.champion_status.clinched));
 args.championshipDrivers[0].points_start=401;
 assert.equal(calculateRaceView(args).championshipMeta.clinchedDriverNumber,12);
});
test('finished race uses confirmed final standings rather than projected finishing positions',()=>{
 const args={...input(),sessionInfo:{year:2026,session_name:'Race'},sessionFinished:true,remainingChampionshipPoints:25,
 championshipDrivers:[{driver_number:12,points_start:370,points_current:400},{driver_number:44,points_start:350,points_current:350}]};
 assert.equal(calculateRaceView(args).championshipMeta.clinchedDriverNumber,12);
});
test('Q2 tower and session best use Q2 times; Hadjar faster Q1 does not beat Hamilton',()=>{
 const r=calculateRaceView(input());
 assert.equal(r.qualifyingPhase,2);
 assert.equal(r.results[0].driver_number,44);
 assert.equal(r.results.find(d=>d.driver_number===6).best_lap_raw,85.1);
 assert.equal(r.sessionBests.lap.driver,'HAM');
 assert.equal(r.results[1].gap_to_leader,'+0.522s');
});
test('phase fallback without positions does not rank an eliminated Q1 PB above Q2',()=>{
 const r=calculateRaceView({...input(),positions:[]});
 assert.deepEqual(r.results.map(d=>d.driver_number),[44,6,12]);
 assert.equal(r.results[2].gap_to_leader,'Q1');
});
test('live timing memory cannot restore a Q1 PB after Q2 starts or a deleted Q2 time',()=>{
 const args=input();
 const engine=new LiveSessionEngine();
 const q1={...args,raceControl:[phase(1,0)],laps:args.laps.slice(0,3)};
 engine.hydrate({...calculateRaceView(q1),_liveSeed:q1},123);
 engine.hydrate({...calculateRaceView(args),_liveSeed:args},123);
 let result=engine.getSnapshot().data;
 assert.equal(result.results[0].driver_number,44);
 assert.equal(result.results.find(d=>d.driver_number===6).best_lap_raw,85.1);
 engine.ingest('race_control',{date:date(33),driver_number:44,message:'CAR 44 LAP TIME 1:24.578 DELETED - LAP 2'});
 result=engine.getSnapshot().data;
 assert.equal(result.results.find(d=>d.driver_number===44).best_lap,'-');
});
test('broadcast delay keeps Q1 and Q2 snapshots on their respective timeline',()=>{
 const hub=new BroadcastSyncHub();
 const sent=[];
 const client={readyState:1,send:payload=>sent.push(JSON.parse(payload))};
 hub.registerClient(client);
 const now=Date.now();
 const args=input();
 hub.recordRace({timestamp:now-60000,sessionKey:123,data:calculateRaceView({...args,raceControl:[phase(1,0)],laps:args.laps.slice(0,3)})});
 hub.recordRace({timestamp:now-10000,sessionKey:123,data:calculateRaceView(args)});
 const original=Date.now;
 try {
  Date.now=()=>now;
  hub.configureDelay(client,37);
  assert.equal(hub.getRaceAtOrBefore(hub.getPresentationTime(client)).message.data.qualifyingPhase,1);
  hub.flush(now+27001);
  assert.equal(sent.at(-1).data.qualifyingPhase,2);
  assert.equal(sent.at(-1).data.results[0].driver_number,44);
 } finally {Date.now=original;}
});
test('phase transitions preserve lap history, while an out lap resets the current round best',()=>{
 const args=input();
 args.laps=args.laps.filter(l=>l.driver_number!==6 || l.lap_number===1);
 args.laps.push({...lap(6,2,28,null),lap_duration:null,is_pit_out_lap:true});
 const result=calculateRaceView(args).results.find(d=>d.driver_number===6);
 assert.equal(result.best_lap,'-');
 assert.equal(result.qualifying_phase,2);
 assert.equal(result.lapsHistory.length,1);
});
test('practice continues to rank whole-session PBs and race order remains official',()=>{
 const args=input();
 assert.equal(calculateRaceView({...args,sessionInfo:{session_name:'Practice 3'}}).results[0].driver_number,6);
 assert.equal(calculateRaceView({...args,sessionInfo:{session_name:'Race'}}).results[0].driver_number,44);
});
