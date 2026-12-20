// Lossless, deterministic segmentation: preserve every Unicode code unit and
// break at a scene heading or paragraph when possible. This is preparation,
// not AI writing, shot inference, scene generation or a paid Director call.
export const SEGMENT_LIMIT=4200;
export function segmentScreenplay(script,max=SEGMENT_LIMIT){
 if(typeof script!=='string'||!script.length)return [];
 if(!Number.isInteger(max)||max<64||max>4500)throw Error('Invalid segment size.');
 const parts=[];let start=0;
 while(start<script.length){
  let end=Math.min(start+max,script.length);
  if(end<script.length){
   const chunk=script.slice(start,end);
   const headings=[...chunk.matchAll(/\n(?=(?:INT\.|EXT\.|INT\/EXT\.|EXT\/INT\.|SCENE\s+\d))/gi)];
   const heading=headings.at(-1)?.index;
   const paragraph=chunk.lastIndexOf('\n\n'),line=chunk.lastIndexOf('\n'),space=chunk.lastIndexOf(' ');
   const min=Math.floor(max*0.55);
   const split=[heading,paragraph,line,space].find(n=>Number.isInteger(n)&&n>=min);
   if(split!=null)end=start+split+1;
   if(/[\uD800-\uDBFF]/.test(script[end-1]))end--;
  }
  const text=script.slice(start,end);
  parts.push({number:parts.length+1,start,end,text});start=end;
 }
 return parts;
}
