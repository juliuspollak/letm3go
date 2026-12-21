// Two courses of solid ice, staggered seams and a snow cap on exposed blocks.
export default function CampShield({cover}){
 return <g transform="translate(0 -65)" className="camp-wall">
  <defs>
   <linearGradient id="block-ice" x2=".15" y2="1">
    <stop stopColor="#d8fcff"/><stop offset=".35" stopColor="#84dffb"/>
    <stop offset=".9" stopColor="#3893d4"/><stop offset="1" stopColor="#2461a8"/>
   </linearGradient>
  </defs>
  {[0,1,2,3,4,5].map(i=>{
   const col=i%3,row=Math.floor(i/3),w=row?[45,57,69][col]:[69,57,45][col];
   const x=(row?[-87,-41,17]:[-87,-17,41])[col];
   if(i>=cover)return null;
   return <g key={i} transform={`translate(${x} ${row?-21:2})`}>
    <rect width={w} height="22" rx="3" stroke="#28628c" strokeWidth="2" fill="url(#block-ice)"/>
    <path d={`M1 2 6-4H${w+2}L${w-1} 2Z`} fill="#b5edff" stroke="#e8ffff"/>
    <path d="M6 19 18 3H26L13 19ZM19 19 31 3H34L22 19Z" fill="#fff" opacity=".38"/>
    <path d={`M3 5V18H${w-4}`} stroke="#c8f8ff" strokeWidth="1.4"/>
    {i+3>=cover&&<path d={`M1 1Q4-6 13-4L${w-9}-5Q${w+4}-5 ${w} 2L${w-9} 3Q${w-14} 10 ${w-17} 3H12Q6 10 5 3Z`} fill="#f8ffff"/>}
    {i===cover-1&&cover<6&&<path d="M26 0 21 8 28 11 17 21M21 8 11 6M28 11 39 8" stroke="#266da4" strokeWidth="1.6"/>}
   </g>;
  })}
 </g>;
}
