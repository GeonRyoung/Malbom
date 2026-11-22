import * as THREE from 'three';

// Model-space reference landmarks, not measured points from an individual.
export function createGuide(viewport){
  const NS='http://www.w3.org/2000/svg';
  const make=(tag,attributes)=>{const el=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attributes))el.setAttribute(k,v);return el;};
  const svg=make('svg',{class:'anatomy-guide','aria-label':'윗잇몸, 입천장 앞쪽, 여린입천장 위치 안내',role:'img'});
  viewport.append(svg);
  const landmarks=[
    {name:'윗잇몸',region:'alveolar',point:[0,5.425,1.122]},
    {name:'입천장 앞쪽',region:'palatal',point:[0,5.495,1.01]},
    {name:'여린입천장',region:'velar',point:[0,5.486,.65]},
  ].map(item=>{
    const group=make('g',{}),line=make('path',{fill:'none'}),dot=make('circle',{r:5}),label=make('text',{'text-anchor':'middle'});
    label.textContent=item.name;group.append(line,dot,label);svg.append(group);
    return {...item,point:new THREE.Vector3(...item.point),group,line,dot,label};
  });
  return {update(camera,visible,region){
    svg.style.display=visible?'block':'none';if(!visible)return;
    const w=viewport.clientWidth,h=viewport.clientHeight;
    svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
    for(const [i,item]of landmarks.entries()){
      const p=item.point.clone().project(camera),x=(p.x+1)*w/2,y=(1-p.y)*h/2;
      const lx=w*(.18+i*.32),ly=80;
      item.group.setAttribute('class',item.region===region?'is-contact':'');
      item.dot.setAttribute('cx',x);item.dot.setAttribute('cy',y);
      item.line.setAttribute('d',`M ${lx} ${ly+9} L ${lx} ${ly+27} L ${x} ${y}`);
      item.label.setAttribute('x',lx);item.label.setAttribute('y',ly);
    }
  }};
}
