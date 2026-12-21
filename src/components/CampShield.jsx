import ice from '../assets/snowball/ice-block.png';
import slab from '../assets/snowball/ice-slab.png';

// Ordered from the foundation up. Aim points in snowDefense use the same
// local centres, so the exact block marked by the crawler is removed.
const blocks=[
 [-52,-52,77,35,-2,ice],[11,-52,65,34,2,slab],[64,-52,56,34,-4,ice],
 [-64,-76,54,33,4,ice],[-12,-76,62,39,-7,ice],[52,-76,75,31,3,slab],
];
export default function CampShield({cover}){
 return <g className="camp-wall">
  {blocks.slice(0,cover).map(([x,y,w,h,angle,src],i)=>
   <g key={i} transform={`translate(${x} ${y}) rotate(${angle}) scale(${i%2?-1:1} 1)`}>
    <image href={src} x={-w/2} y={-h/2} width={w} height={h} preserveAspectRatio="none"/>
    {i===cover-1&&cover<6&&<path d="M-9-11 1-4-4 2 3 12M-4 2-15 4M1-4 13-6" stroke="#e2ffff" opacity=".8" strokeWidth="1.3"/>}
   </g>)}
 </g>;
}
