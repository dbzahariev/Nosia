// Shared color wording; extracted without changing v0.15.0 behavior.
export function describeColor(color:string, legacy:boolean|'kiwi'=false){
  // Read-only historical wording for exact recognition of saved pre-Kiwi prompts.
  const preKiwi=legacy==='kiwi';legacy=legacy===true;
  const hex=color.replace('#','');
  const value=hex.length===3?hex.split('').map(v=>v+v).join(''):hex;
  const n=parseInt(value,16),r=(n>>16)&255,g=(n>>8)&255,b=n&255;
  const rn=r/255,gn=g/255,bn=b/255,max=Math.max(rn,gn,bn),min=Math.min(rn,gn,bn),delta=max-min;
  let h=0;
  if(delta){if(max===rn)h=60*(((gn-bn)/delta)%6);else if(max===gn)h=60*((bn-rn)/delta+2);else h=60*((rn-gn)/delta+4);}
  if(h<0)h+=360;
  const l=(max+min)/2;
  // Integer RGB arithmetic avoids moving exact saturation thresholds (e.g. .22)
  // below their boundary through normalized floating-point subtraction.
  const high=Math.max(r,g,b),low=Math.min(r,g,b);
  const sat=legacy?(delta===0?0:delta/(1-Math.abs(2*l-1))):high===low?0:(high-low)/(255-Math.abs(high+low-255));
  let hueBg='зелено',hueEn='green';
  if(h<15||h>=330){hueBg='червено';hueEn='red';}
  else if(h< 40){hueBg='оранжево';hueEn='orange';}
  else if(h<65){hueBg='жълто';hueEn='yellow';}
  else if(h<90){hueBg='жълто-зелено';hueEn='yellow-green';}
  else if(h<165){hueBg='зелено';hueEn='green';}
  else if(h<195){hueBg='тюркоазено';hueEn='teal';}
  else if(h<255){hueBg='синьо';hueEn='blue';}
  else if(h<285){hueBg='виолетово';hueEn='violet';}
  else if(h<330){hueBg='пурпурно';hueEn='magenta';}
  else{hueBg='червено';hueEn='red';}
  // Compatibility is read-only: old wording is used solely to recognize saved text.
  if(legacy && h>=65 && h<90){hueBg='зелено';hueEn='green';}
  // HSL lightness .5 includes vivid spectral colors; high RGB value distinguishes
  // them from dark saturated colors. Hue intervals are lower-inclusive.
  const bright=!legacy && sat>=.78 && max>=.8 && l>=.38 && l<=.65;
  const toneBg=l<.2?'много тъмно':l<.38?'тъмно':l>.82?'много светло':l>.65?'светло':bright?'ярко':'средно';
  const toneEn=l<.2?'very dark':l<.38?'dark':l>.82?'very light':l>.65?'light':bright?'bright':'medium';
  const highly=legacy?sat>.78:sat>=.78;
  const mutedBg=sat<.22?'приглушено '+hueBg+' със сивкав оттенък':sat<.42?'умерено наситено '+hueBg:highly?(legacy?'наситено и ярко ':'силно наситено ')+hueBg:'меко наситено '+hueBg;
  const mutedEn=sat<.22?'muted '+hueEn+' with a gray undertone':sat<.42?'moderately saturated '+hueEn:highly?(legacy?'vivid and highly saturated ':'highly saturated ')+hueEn:'softly saturated '+hueEn;
  const rgb='RGB ('+r+', '+g+', '+b+')';
  // NOS-26: approved wording for this exact swatch only; numeric color is unchanged.
  if(!legacy&&!preKiwi&&value.toUpperCase()==='212A18'){
   return {hex:'#212A18',rgb,hueBg:'маслиненозелено',hueEn:'olive green',
    bg:'много тъмно маслиненозелено, почти черно',en:'very dark olive green, almost black'};
  }
  if(!legacy && delta===0){
   hueBg=r===0?'черно':r===255?'бяло':'сиво';hueEn=r===0?'black':r===255?'white':'gray';
   return {hex:'#'+value.toUpperCase(),rgb,hueBg,hueEn,bg:r===0||r===255?hueBg:toneBg+' '+hueBg,en:r===0||r===255?hueEn:toneEn+' '+hueEn};
  }
  return {hex:'#'+value.toUpperCase(),rgb,hueBg,hueEn,bg:toneBg+' '+mutedBg,en:toneEn+' '+mutedEn};
 }
