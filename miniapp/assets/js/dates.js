(function(){
  function parseDateSafe(d){
    if (d instanceof Date) return d;
    if (typeof d === 'number') return new Date(d);
    if (typeof d === 'string'){
      const s = d.trim();
      if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(s)){
        return new Date(s.replace(' ', 'T') + 'Z');
      }
      return new Date(s);
    }
    return new Date(d||0);
  }
  window.parseDateSafe = parseDateSafe;
})();
