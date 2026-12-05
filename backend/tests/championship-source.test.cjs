const {test}=require('node:test');
const assert=require('node:assert/strict');
const axios=require('axios');
const {getRaceDetails}=require('../dist/services/dataService');
test('qualifying with no championship rows loads final points from the previous race, including live hydration seed',async()=>{
 const original=axios.get;
 const calls=[];
 const session={session_key:556677,year:2026,session_name:'Qualifying',session_type:'Qualifying',date_start:'2026-12-05T14:00:00Z',date_end:'2099-12-05T15:00:00Z'};
 const previous={session_key:556676,year:2026,session_name:'Race',date_start:'2026-11-29T14:00:00Z',date_end:'2026-11-29T16:00:00Z'};
 const future={session_key:556678,year:2026,session_name:'Race',date_start:'2026-12-06T14:00:00Z'};
 axios.get=async url=>{
  calls.push(url);
  if(url.includes('/sessions?year='))return {data:[previous,session,future]};
  if(url.includes('/sessions?'))return {data:[session]};
  if(url.includes('/drivers?'))return {data:[{driver_number:12,full_name:'Kimi Antonelli'},{driver_number:44,full_name:'Lewis Hamilton'}]};
  if(url.includes('/championship_drivers?session_key=556676'))return {data:[{driver_number:12,points_start:360,points_current:400,position_current:1},{driver_number:44,points_start:350,points_current:350,position_current:2}]};
  return {data:[]};
 };
 try {
  const result=await getRaceDetails('556677',true);
  assert.equal(result.championshipMeta.clinchedDriverNumber,12);
  assert.equal(result.results.find(d=>d.driver_number===12).champion_status.titles,1);
  assert.equal(result._liveSeed.championshipDrivers.find(d=>d.driver_number===12).points_start,400);
  assert.equal(calls.filter(url=>url.includes('/championship_drivers?session_key=556676')).length,1);
 } finally {axios.get=original;}
});
