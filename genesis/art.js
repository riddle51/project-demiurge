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
  const sprites={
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
    const image=document.createElement("canvas");image.width=16;image.height=16;
    const ctx=image.getContext("2d");
    rows.forEach((row,y)=>[...row].forEach((c,x)=>{
      if(c===" ")return;
      let color=ink[c];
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
