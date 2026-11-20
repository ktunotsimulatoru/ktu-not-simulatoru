// Yayındaki özellik anahtarları. Değerler src/ozellikler.json dosyasından
// derleme sırasında (__NK_OZELLIKLER__) gelir; derlenmemiş ortamda ikisi de kapalı sayılır.
/* global __NK_OZELLIKLER__ */
const OZELLIKLER = Object.freeze(typeof __NK_OZELLIKLER__ === 'object' && __NK_OZELLIKLER__
    ? { notKutusu: __NK_OZELLIKLER__.notKutusu === true, uyelik: __NK_OZELLIKLER__.uyelik === true }
    : { notKutusu: false, uyelik: false });

export { OZELLIKLER };
