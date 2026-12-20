import {useLayoutEffect,useRef} from 'react';

// Keep the fragments mounted so remote damage animates on the defender's
// updates too. Only a transition from a positive count can cause a burst.
export default function IceShield({hp,capacity=3}){
 const previous=useRef(hp),burst=useRef(null);
 useLayoutEffect(()=>{
  if(previous.current>0&&!hp&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
   Array.from(burst.current.children).forEach((piece,i)=>{
    const angle=i*Math.PI/4;
    piece.animate?.([
     {transform:'translate(0,0) rotate(0)',opacity:1},
     {transform:`translate(${Math.cos(angle)*48}px,${Math.sin(angle)*42+14}px) rotate(${i*57}deg)`,opacity:0}
    ],{duration:430,easing:'ease-out'});
   });
  }
  previous.current=hp;
 },[hp]);
 return <>
  {hp>0&&<div key={hp} className="snow-shield" data-hp={hp} role="img" aria-label={`Shield, ${hp} of ${capacity} hits remaining`}>
   <svg viewBox="0 0 84 40" aria-hidden="true">
    <path d="M3 9 15 3 26 7 39 2 52 6 67 2 81 9 77 29 60 35 42 38 20 35 6 29Z" fill="#1975c5" stroke="#ddffff" strokeWidth="2.5" strokeLinejoin="round"/>
    <path d="M4 10 16 5 29 10 40 4 55 9 67 4 80 10 76 25 56 32 41 35 20 31 8 26Z" fill="currentColor"/>
    <path d="M4 10 20 16 16 5 29 10 20 31 40 14 56 32 55 9 68 14 76 25 80 10 67 4 55 9 40 4 29 10" fill="white" opacity=".56"/>
    <path d="M8 26 20 16 20 31ZM29 10 40 14 41 35 20 31ZM56 32 68 14 76 25Z" fill="#0664ba" opacity=".46"/>
    <path d="M5 10 20 16 40 14 54 17 68 14 79 10M20 16V30M55 17 56 31" fill="none" stroke="white" opacity=".8"/>
    {hp<capacity&&<path className="shield-crack" d="M25 7 32 16 26 21 37 24 32 35M32 16 40 12M26 21 19 24"/>}
    {capacity>1&&hp===1&&<path className="shield-crack" d="M67 3 58 13 62 20 48 25 55 34M62 20 73 23M48 25 39 18 37 24"/>}
   </svg>
   <div aria-hidden="true">{[1,2,3].slice(0,capacity).map(n=><i key={n} className={n<=hp?'intact':''}/>)}</div>
  </div>}
  <div className="shield-fragments" ref={burst} aria-hidden="true">{Array.from({length:8},(_,i)=><i key={i}/>)}</div>
 </>;
}
