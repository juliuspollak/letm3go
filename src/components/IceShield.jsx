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
   <svg viewBox="0 0 80 84" aria-hidden="true">
    <path d="M40 3 73 15 72 43Q69 65 40 81 11 65 8 43L7 15Z" fill="currentColor" fillOpacity=".24" stroke="currentColor" strokeWidth="4" strokeLinejoin="round"/>
    <path d="M40 6 70 17 62 22 40 14 18 22 10 17Z" fill="#fff" opacity=".76"/>
    <path d="M10 17 18 22 18 45 26 63 12 47ZM70 17 62 22 62 45 54 63 68 47Z" fill="currentColor" opacity=".68"/>
    <path d="M40 9 67 19 66 43Q64 60 40 74 16 60 14 43L13 19Z" stroke="white" strokeOpacity=".72" strokeWidth="1.5" fill="none"/>
    {hp<capacity&&<path className="shield-crack" d="M71 23 54 32 58 39 44 44 48 52 38 63M54 32 51 22 44 18M58 39 69 42"/>}
    {capacity>1&&hp===1&&<path className="shield-crack" d="M9 26 24 33 19 40 34 45 30 54 44 44M24 33 30 19 25 9M30 54 19 57M48 52 56 61 55 71M38 63 42 77"/>}
   </svg>
   <div aria-hidden="true">{[1,2,3].slice(0,capacity).map(n=><i key={n} className={n<=hp?'intact':''}/>)}</div>
  </div>}
  <div className="shield-fragments" ref={burst} aria-hidden="true">{Array.from({length:8},(_,i)=><i key={i}/>)}</div>
 </>;
}
