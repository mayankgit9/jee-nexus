// JEE NEXUS — per-mock percentile / rank estimation (attempt analysis only).
// No general/standalone estimator: percentile exists only inside the analysis
// of a mock the student attempted, computed for THAT mock.
//  1. PYQ papers: exact paper identified from question publicIds. Where
//     shift-wise marks-vs-percentile tables were published post-result
//     (Jan 2025 all shifts, Apr 2025 published levels, Jan 2024 anchors),
//     interpolate on that exact shift's curve. Otherwise year/session curve
//     shifted by this paper's difficulty mix, wider band.
//  2. Custom tests: transparent difficulty model (easy/medium/tough mix,
//     subjects, time-per-question, accuracy, length) -> equivalent score ->
//     recent-session curve. Every factor shown in UI.
// NTA publishes no official marks->percentile table (percentile is within
// shift). Sources: jeeinfo.in/jee-main/marks-vs-percentile-2025,
// vedantu.com/jee-main/jee-main-marks-vs-percentile-2025 (Jan 2025 99%ile
// 148-200 by shift, Apr 2025 172-203), Jan 2024 shift anchors (99%ile
// 151-236), year trends 2019-2026 (99%ile ~150 in 2023, ~174 in 2024).
// Always an ESTIMATE with explicit band.

export interface MockPercentileEstimate {
  percentile: number
  percentileBand: [number, number]
  rankRange: [number, number]
  candidateBase: number
  basis: 'exact-shift' | 'year-session' | 'custom-model'
  basisLabel: string
  marksFor99: number
  factors: { label: string; detail: string }[]
  sourceNote: string
  isEstimate: true
}
type Anchor = [marks: number, percentile: number]
const BASE_CURVE: Anchor[] = [
  [-75,4],[0,36],[15,55],[30,68],[45,78],[60,85.5],[75,90],[90,93.4],
  [105,95.6],[120,97],[135,98],[150,98.65],[165,99.05],[180,99.38],
  [195,99.6],[215,99.82],[235,99.92],[255,99.965],[275,99.99],[290,99.995],[300,100],
]
const SHIFT_ANCHORS: Record<string, Anchor[]> = {
  '2025-01-22-M': [[74,90],[78,91],[85,92],[88,93],[94,94],[101,95],[110,96],[120,97],[133,98],[158,99]],
  '2025-01-22-E': [[98,90],[102,91],[108,92],[115,93],[122,94],[129,95],[138,96],[149,97],[163,98],[186,99]],
  '2025-01-23-M': [[89,90],[95,91],[101,92],[106,93],[112,94],[120,95],[129,96],[140,97],[154,98],[178,99]],
  '2025-01-23-E': [[101,90],[104,91],[111,92],[120,93],[124,94],[132,95],[140,96],[152,97],[165,98],[188,99]],
  '2025-01-24-M': [[85,90],[91,91],[97,92],[104,93],[111,94],[121,95],[131,96],[144,97],[158,98],[183,99]],
  '2025-01-24-E': [[112,90],[115,91],[121,92],[127,93],[133,94],[142,95],[151,96],[162,97],[177,98],[200,99]],
  '2025-01-28-M': [[70,90],[76,91],[85,92],[85,93],[90,94],[96,95],[105,96],[114,97],[126,98],[148,99]],
  '2025-01-28-E': [[90,90],[99,91],[104,92],[105,93],[111,94],[118,95],[127,96],[136,97],[149,98],[170,99]],
  '2025-01-29-M': [[94,90],[95,91],[109,92],[110,93],[116,94],[123,95],[130,96],[140,97],[153,98],[174,99]],
  '2025-01-29-E': [[101,90],[109,91],[113,92],[115,93],[120,94],[127,95],[136,96],[144,97],[154,98],[176,99]],
  '2025-04-02-M': [[100,92],[117,95],[150,98],[173,99]],
  '2025-04-02-E': [[125,92],[147,95],[182,98],[203,99]],
  '2025-04-03-M': [[111,92],[127,95],[152,98],[174,99]],
  '2025-04-03-E': [[121,92],[142,95],[174,98],[201,99]],
  '2025-04-04-E': [[107,92],[125,95],[156,98],[177,99]],
  '2025-04-08-E': [[113,92],[133,95],[162,98],[185,99]],
  '2024-01-27-M': [[204,97.5],[213,98],[223,98.5],[236,99],[254,99.5],[278,99.9]],
  '2024-01-27-E': [[177,97.5],[185,98],[196,98.5],[211,99],[233,99.5],[264,99.9]],
  '2024-01-29-M': [[171,97.5],[180,98],[190,98.5],[203,99],[225,99.5],[264,99.9]],
  '2024-01-29-E': [[181,97.5],[189,98],[199,98.5],[212,99],[232,99.5],[268,99.9]],
  '2024-01-30-M': [[159,97.5],[169,98],[179,98.5],[193,99],[216,99.5],[257,99.9]],
  '2024-01-30-E': [[158,97.5],[167,98],[178,98.5],[191,99],[214,99.5],[255,99.9]],
  '2024-01-31-M': [[141,97.5],[148,98],[158,98.5],[170,99],[191,99.5],[233,99.9]],
  '2024-01-31-E': [[124,97.5],[131,98],[139,98.5],[151,99],[171,99.5],[215,99.9]],
  '2024-02-01-M': [[133,97.5],[141,98],[150,98.5],[161,99],[180,99.5],[224,99.9]],
  '2024-02-01-E': [[139,97.5],[148,98],[161,98.5],[172,99],[200,99.5],[252,99.9]],
}
const YEAR_PROFILE: Record<number,{marks99:number;candidates:number;note:string}> = {
  2019:{marks99:190,candidates:1150000,note:'2019 was a 360-mark paper; score scaled to /300'},
  2020:{marks99:175,candidates:1120000,note:'2020 session trend'},
  2021:{marks99:165,candidates:1010000,note:'2021 four-session trend'},
  2022:{marks99:160,candidates:910000,note:'2022 session trend'},
  2023:{marks99:150,candidates:1170000,note:'2023: ~150 marks reached 99 percentile'},
  2024:{marks99:174,candidates:1240000,note:'2024: ~174 marks reached 99 percentile (151-236 by shift)'},
  2025:{marks99:176,candidates:1258136,note:'2025: 99 percentile needed 148-203 by shift'},
  2026:{marks99:180,candidates:1538468,note:'2026 session trend'},
}
function interp(curve:Anchor[],marks:number):number{
  const m=Math.max(curve[0][0],Math.min(300,marks))
  for(let i=1;i<curve.length;i++){ if(m<=curve[i][0]){ const [m0,p0]=curve[i-1];const [m1,p1]=curve[i]; return m1===m0?p1:p0+((m-m0)/(m1-m0))*(p1-p0) } }
  return curve[curve.length-1][1]
}
function marksAt(curve:Anchor[],percentile:number):number{
  for(let i=1;i<curve.length;i++){ if(percentile<=curve[i][1]){ const [m0,p0]=curve[i-1];const [m1,p1]=curve[i]; return Math.round(p1===p0?m1:m0+((percentile-p0)/(p1-p0))*(m1-m0)) } }
  return 300
}
function shiftedTo99(curve:Anchor[],target99:number):Anchor[]{
  const d=target99-marksAt(curve,99)
  return curve.map(([m,p])=>[Math.max(-75,Math.min(300,m+d)),p] as Anchor)
}
function withTails(anchors:Anchor[]):Anchor[]{
  const s=[...anchors].sort((a,b)=>a[0]-b[0]); const lo=s[0]; const hi=s[s.length-1]
  const loD=lo[0]-marksAt(BASE_CURVE,lo[1]); const hiD=hi[0]-marksAt(BASE_CURVE,hi[1])
  const below=BASE_CURVE.filter(([,p])=>p<lo[1]).map(([m,p])=>[m+loD,p] as Anchor)
  const above=BASE_CURVE.filter(([,p])=>p>hi[1]).map(([m,p])=>[Math.min(300,m+hiD),p] as Anchor)
  return [...below,...s,...above].sort((a,b)=>a[0]-b[0])
}
function rankBand(p:number,candidates:number,spreadPct:number):[number,number]{
  const point=Math.max(1,Math.round(((100-p)/100)*candidates))
  const spread=Math.max(30,Math.round(point*spreadPct))
  return [Math.max(1,point-spread),point+spread]
}
const round2=(n:number)=>Math.round(n*100)/100
export interface DifficultyMix{easy:number;medium:number;tough:number;unknown:number}
export function difficultyIndex(mix:DifficultyMix):number{
  const t=mix.easy+mix.medium+mix.tough+mix.unknown
  return t===0?0.45:(mix.easy*0.15+mix.medium*0.45+mix.tough*0.85+mix.unknown*0.45)/t
}
export interface PaperIdentity{year:number;date:string;shift:'M'|'E';label:string}
export function identifyPaper(publicIds:string[]):PaperIdentity|null{
  const counts=new Map<string,number>()
  for(const id of publicIds){
    const m=id.match(/^PYQ(\d{2})-(\d{2})(\d{2})-([ME])-[PCM]-\d+$/); if(!m) continue
    const key=`${2000+Number(m[1])}-${m[2]}-${m[3]}-${m[4]}`
    counts.set(key,(counts.get(key)??0)+1)
  }
  let best:string|null=null,bestN=0
  for(const [k,n] of counts) if(n>bestN){best=k;bestN=n}
  if(!best||bestN<Math.max(10,publicIds.length*0.5)) return null
  const [y,mo,d,shift]=best.split('-')
  const month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(mo)-1]
  return {year:Number(y),date:`${y}-${mo}-${d}`,shift:shift as 'M'|'E',label:`${Number(d)} ${month} ${y} ${shift==='M'?'Morning':'Evening'} shift`}
}
export function estimateForPaper(args:{paper:PaperIdentity;marks:number;maxMarks:number;mix:DifficultyMix}):MockPercentileEstimate{
  const {paper,mix}=args
  const scaled=args.maxMarks>0?(args.marks/args.maxMarks)*300:args.marks
  const profile=YEAR_PROFILE[paper.year]??YEAR_PROFILE[2025]
  const exact=SHIFT_ANCHORS[`${paper.date}-${paper.shift}`]
  const factors:{label:string;detail:string}[]=[]
  let curve:Anchor[],basis:MockPercentileEstimate['basis'],band:number,label:string
  if(exact){
    curve=withTails(exact);basis='exact-shift';band=0.18;label=`Exact ${paper.label} curve`
    factors.push({label:'Shift curve',detail:`Published marks-vs-percentile anchors for the ${paper.label} (99%ile at ${marksAt(curve,99)} marks)`})
  }else{
    const di=difficultyIndex(mix); const adj=Math.round((0.45-di)*60)
    curve=shiftedTo99(BASE_CURVE,profile.marks99+adj);basis='year-session';band=0.45
    label=`${paper.year} session curve · ${paper.label}`
    factors.push({label:'Session curve',detail:profile.note})
    factors.push({label:'This paper difficulty',detail:`${mix.tough} tough · ${mix.medium} medium · ${mix.easy} easy — ${adj===0?'typical mix, no adjustment':`${adj>0?'+':''}${adj} marks shift vs session average`}`})
  }
  const percentile=round2(Math.max(0,Math.min(100,interp(curve,scaled))))
  return {percentile,percentileBand:[round2(Math.max(0,percentile-band)),round2(Math.min(100,percentile+band))],
    rankRange:rankBand(percentile,profile.candidates,exact?0.25:0.45),candidateBase:profile.candidates,
    basis,basisLabel:label,marksFor99:marksAt(curve,99),factors,
    sourceNote:exact?'Interpolated on the published shift-wise marks-vs-percentile table for this exact paper (post-result analyses; NTA publishes no official table). Band ±0.18 percentile.':'No published shift table for this paper — estimated from that year/session trend adjusted for this paper difficulty mix. Band ±0.45 percentile; ballpark only.',
    isEstimate:true}
}
export function estimateForCustom(args:{marks:number;maxMarks:number;mix:DifficultyMix;subjects:number;questions:number;durationMinutes:number|null;accuracy:number}):MockPercentileEstimate{
  const {mix}=args
  const scaled=args.maxMarks>0?(args.marks/args.maxMarks)*300:args.marks
  const di=difficultyIndex(mix); const factors:{label:string;detail:string}[]=[]
  const diffAdj=(di-0.45)*90
  factors.push({label:'Difficulty mix',detail:`${mix.tough} tough · ${mix.medium} medium · ${mix.easy} easy${mix.unknown?` · ${mix.unknown} untagged`:''} → ${diffAdj>=0?'+':''}${diffAdj.toFixed(0)} equivalent marks`})
  const subjAdj=args.subjects>=3?0:args.subjects===2?-4:-9
  factors.push({label:'Subjects',detail:`${args.subjects} subject${args.subjects===1?'':'s'}${subjAdj?` → ${subjAdj} marks (narrower than a full paper)`:' — full-paper breadth'}`})
  let timeAdj=0
  if(args.durationMinutes&&args.questions>0){
    const mpq=args.durationMinutes/args.questions
    timeAdj=Math.max(-12,Math.min(12,(2.4-mpq)*14))
    factors.push({label:'Time pressure',detail:`${mpq.toFixed(1)} min/question vs 2.4 in JEE Main → ${timeAdj>=0?'+':''}${timeAdj.toFixed(0)} marks`})
  }
  const accAdj=Math.max(-6,Math.min(6,(args.accuracy-70)/6))
  factors.push({label:'Accuracy',detail:`${Math.round(args.accuracy)}% of attempts correct → ${accAdj>=0?'+':''}${accAdj.toFixed(0)} marks`})
  const lenAdj=args.questions>=60?0:args.questions>=30?-2:-5
  if(lenAdj) factors.push({label:'Test length',detail:`${args.questions} questions → ${lenAdj} marks, wider band`})
  const equivalent=scaled+diffAdj+subjAdj+timeAdj+accAdj+lenAdj
  const curve=shiftedTo99(BASE_CURVE,178)
  const percentile=round2(Math.max(0,Math.min(100,interp(curve,equivalent))))
  const band=args.questions>=60?0.5:args.questions>=30?0.7:1.0
  return {percentile,percentileBand:[round2(Math.max(0,percentile-band)),round2(Math.min(100,percentile+band))],
    rankRange:rankBand(percentile,1400000,0.5),candidateBase:1400000,basis:'custom-model',
    basisLabel:'Custom-test difficulty model',marksFor99:marksAt(curve,99),factors,
    sourceNote:`Modelled, not measured: your ${Math.round(scaled)}/300-equivalent score becomes ${Math.round(equivalent)} after the factors above, then maps on the recent-session curve. Band ±${band} percentile.`,
    isEstimate:true}
}
