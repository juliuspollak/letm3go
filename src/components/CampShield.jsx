import {wallBlocks,wallCentres} from '../lib/snowDefense.js';
import ice from '../assets/snowball/ice-block.webp';
import slab from '../assets/snowball/ice-slab.webp';

// Ordered from the foundation up. Aim points in snowDefense use the same
// local centres, so the exact block marked by the crawler is removed.
const blocks=[
 [77,35,-2,ice],[65,34,2,slab],[56,34,-4,ice],
 [54,33,4,ice],[62,39,-7,ice],[75,31,3,slab],
];
export default function CampShield({camp}){
 const present=wallBlocks(camp);
 return <g className="camp-wall">
  {present.map(i=>{
   const [x,y]=wallCentres[i],[w,h,angle,src]=blocks[i];
   return <g key={i} transform={`translate(${x} ${y}) rotate(${angle}) scale(${i%2?-1:1} 1)`}>
    <image href={src} x={-w/2} y={-h/2} width={w} height={h} preserveAspectRatio="none"/>
    {i===present.at(-1)&&present.length<6&&<path d="M-9-11 1-4-4 2 3 12M-4 2-15 4M1-4 13-6" stroke="#e2ffff" opacity=".8" strokeWidth="1.3"/>}
   </g>;})}
 </g>;
}
