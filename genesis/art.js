// Original portraits. A single sprite also identifies a one-column actor on the north-up map.
// Palette swaps use the committed snapshot, never inferred behavior.
(function(G){
  "use strict";
  const ink={
    "#":"#132932", k:"#293d49", K:"#405564", s:"#65818b", S:"#91acb4", w:"#d6e0da", W:"#fff6df",
    y:"#ffef95", Y:"#ffcb50", o:"#f29535", O:"#bd5e2a", r:"#ff694d", b:"#133f53", B:"#256477",
    t:"#69eff4", T:"#ccfffa", p:"#9d8dfb", P:"#dbc7ff", h:"#256859", H:"#16846a", g:"#59b875",
    G:"#a4de77", l:"#d5ff8a", d:"#854c31", D:"#592e28", C:"#5bddb2", c:"#219587"
  };
  // The selected 16px pawn from 24af343. Two bands identify the two parts
  // in the illustrated scene. Neither is an entity kind or a rover skin.
  const ceramic={"#":"#233c46",w:"#fffef1",i:"#f2ead3",s:"#c1c9bd",d:"#829899",
    t:"#99c9bf",g:"#508980",b:"#365e64"};
  const ochre={...ceramic,t:"#ffdfa2",g:"#d18c49",b:"#995839"};
  const plum={...ceramic,t:"#e5c3f7",g:"#8e56a8",b:"#57336e"};
  const dead={...ceramic,w:"#d3d8d4",i:"#b6beb9",s:"#8d9693",d:"#646f70",t:"#9ba3a0",g:"#737d7a",b:"#4e5756"};
  const berry={...ink,"#":"#4e3131",r:"#da504e",o:"#f27e60",O:"#af363d",D:"#7d303b",h:"#366253"};
  const sprites={
    pawn:[
      "......####......",
      ".....#wwwi#.....",
      "....#wwiiis#....",
      "....#wiiiis#....",
      "....#iiiiss#....",
      ".....#sssd#.....",
      "....########....",
      "...#tttggggb#...",
      "....########....",
      ".....#wiis#.....",
      ".....#wiis#.....",
      "....#wiiiss#....",
      "...#wwiiiiss#...",
      "..#sssssssssd#..",
      ".#wwiiiiiiissd#.",
      ".##############."
    ],
    berry:[
      "          ##    ",
      "     ##  #Gg#   ",
      "    #lG##Ggh#   ",
      "    #ggh#h##    ",
      "     ###D#      ",
      "   ##rrrhrr##   ",
      "  #roorryrrrO#  ",
      "  #rWWrrrrrrO#  ",
      "  #rWyrrrOrOO#  ",
      "  #rrrOrrrrOD#  ",
      "   #rrrOrOOD#   ",
      "   #OrrrOOOD#   ",
      "    #OOOOOD#    ",
      "     #ODDD#     ",
      "      ####      ",
      "                "
    ],
    lamp:[
      "       ###      ",
      "      #yYo#     ",
      "    ##kkkK###   ",
      "   #wYYoookkk#  ",
      "   #Kkkkkkkkk#  ",
      "    #YWWyyyO#   ",
      "    #yWWYyyO#   ",
      "    #yWyyyYo#   ",
      "    #YYyyYYO#   ",
      "   #Kkkkkkkkk#  ",
      "    ##oYYO##    ",
      "      #Sk#      ",
      "      #Sk#      ",
      "     ##Sk##     ",
      "    #wYYooO#    ",
      "   #Kkkkkkkk#   "
    ],
    rover:[
      "     ##         ",
      "    #rr#        ",
      "     #s# #####  ",
      "   ###wwWYYoo## ",
      "  #WWWWWWWWWws# ",
      "  #w########Ss# ",
      "  #w#BttkBtt#s# ",
      "  #w#bTtkbTt#s# ",
      "  #s########Ks# ",
      "   #wwwwwwwss#  ",
      " ##oYYokkkooo## ",
      "#w#oYoKtTKoo#Ww#",
      "#s#kKKkkkkkk#ks#",
      " ##SK######sK## ",
      "  #kk#    #kk#  ",
      "  ####    ####  "
    ],
    cell:[
      "      ####      ",
      "     #wSSk#     ",
      "   ############ ",
      "  #WWWwwwSSSSK# ",
      "  #KKkkkkkkkkk# ",
      "  #K#lllllGG#k# ",
      "  #K#GGGGGGG#k# ",
      "  #K#########k# ",
      "  #K#GGGGGgg#k# ",
      "  #K#########k# ",
      "  #K#ggggggg#k# ",
      "  #K#########k# ",
      "  #K#gggggHH#k# ",
      "  #KKkkkkkkkkk# ",
      "  #wwwwwSSSSSk# ",
      "   ###########  "
    ],
    card:[
      "                ",
      "   ##########   ",
      "  #TTTTtttttt#  ",
      "  #w########kS# ",
      "  #w#bcTcTcT#s# ",
      "  #w#bcTcTcT#s# ",
      "  #w#bbbbbbb#s# ",
      "  #w########Ks# ",
      "  #wWwwwwwwwSs# ",
      "  #w########Ks# ",
      "  #w#TTTTttt#s# ",
      "  #w#CCccccc#s# ",
      "  #s#bbbbbbb#K# ",
      "  #SSsssssssSK# ",
      "   ###########  ",
      "                "
    ],
    pine:[
      "       G        ",
      "      lGG       ",
      "      GGg       ",
      "     GggHh      ",
      "    GggHhhb     ",
      "     ghhhb      ",
      "    GgggHhh     ",
      "   GggHHhhhb    ",
      "  ggHHhhhhbbb   ",
      "    ghhhhhb     ",
      "   ggHHhhhhb    ",
      "  ggHHHhhhhbb   ",
      " gHHhhhhhbbbbb  ",
      "    hhhDbbb     ",
      "      ddD       ",
      "      DDD       "
    ],
    maple:[
      "      yyyy      ",
      "    yyYYYYY     ",
      "   yYYYYoooY    ",
      "  YYYooYYooYY   ",
      " YYYoYYoooooOO  ",
      " oYoYYYoooooOO  ",
      " ooooYoOooOOOO  ",
      "  ooooooOOOOr   ",
      "  OoooOOOOOdO   ",
      "    OOdODDD     ",
      "     dddDd      ",
      "       dD       ",
      "       dD       ",
      "       dD       ",
      "      ddDD      ",
      "     dDDDDD     "
    ],
    rock:[
      "                ",
      "                ",
      "                ",
      "       SSSS     ",
      "     SwwwwwS    ",
      "    SwSSSSssS   ",
      "   SwSSSssssKK  ",
      "  SSSSSsssKKKK  ",
      "  sssssssKKKKk  ",
      " SSSssKKKKKkkk  ",
      " SssKKKKKKkkkKk ",
      " sssKKKkkkkkkk# ",
      "  kkkkkk######  ",
      "                "
    ],
    crystal:[
      "      P         ",
      "     TPP        ",
      "    TTPPp       ",
      "    TPPpp       ",
      "    TPppp   T   ",
      "    TPppp  TTt  ",
      "    PPppp  TttB ",
      " P  PPppp TttBB ",
      "PPP PPppp TttB  ",
      " PPppPpppTttBB  ",
      "  PPpppppttBB   ",
      "  SpppppptBBSs  ",
      " sssPpppBBKsssK ",
      " ssssssKKKKKkkk ",
      "  KKKKkkkkkk##  "
    ],
    cube:[
      "       lG       ",
      "     lGGGGg     ",
      "   lGGGGGgggg   ",
      " lGGGGgggggHHHh ",
      " ggggggggHHHhhh ",
      " ggggHHHHHhhhhh ",
      " dggggHHhhhhhhD ",
      " dddggghhhDDDDD ",
      " ddddddhDDDDDDD ",
      " sdddddDDDDDDDD ",
      " sssdddDDDDDDKK ",
      " sssssDDDDKKKKK ",
      "  sssssKKKKKKK  ",
      "    sssKKKKK    ",
      "      sKKK      "
    ],
    stick:[
      "                ",
      "                ",
      "           ###  ",
      "          #ooO# ",
      "         #oOd#  ",
      "        #odD#   ",
      "     ###odD#    ",
      "    #ooood#     ",
      "     ###dD#     ",
      "      #odD#     ",
      "     #oOd#      ",
      "    #odD#       ",
      "   #oOd#        ",
      "  #dDD#         ",
      "   ###          ",
      "                "
    ]
  };
  function key(a){
    const kind=typeof a==="string"?a:a.kind;
    if(typeof a==="string")return kind;
    if(kind==="lamp"&&!a.light||kind==="rover"&&!a.energy||kind==="card"&&!a.program)return kind+"-off";
    if(kind==="cell")return kind+"-"+Math.ceil(4*a.energy/a.capacity);
    return kind;
  }
  const cache=new Map();
  function portrait(a){
    const id=key(a);
    if(cache.has(id))return cache.get(id);
    const [kind,mode]=id.split("-");
    const rows=sprites[kind]||sprites.cube;
    const palette=kind==="pawn"?(mode==="ochre"?ochre:mode==="plum"?plum:mode==="dead"?dead:ceramic):kind==="berry"?berry:ink;
    const image=document.createElement("canvas");image.width=16;image.height=16;
    const ctx=image.getContext("2d");
    rows.forEach((row,y)=>[...row].forEach((c,x)=>{
      if(c===" "||c===".")return;
      let color=palette[c];
      if(mode==="off"){
        if(kind==="lamp"&&y>=5&&y<=8)color=({y:ink.s,Y:ink.K,W:ink.S,O:ink.k,o:ink.K})[c]||color;
        if(kind!=="lamp"&&"TCct".includes(c))color=ink.s;
      }
      if(kind==="cell"&&mode!==undefined&&"lGgH".includes(c)&&y<13-Number(mode)*2)color=ink.b;
      ctx.fillStyle=color;ctx.fillRect(x,y,1,1);
    }));
    const value={image,url:image.toDataURL()};cache.set(id,value);return value;
  }
  G.Art=Object.freeze({portrait,key});
})(globalThis.Logos);
