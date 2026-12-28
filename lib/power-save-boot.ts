/** 開頁前就要讀到，所以放 localStorage；不進備份 */
export const POWER_SAVE_KEY = "float_power_save_v1";

/** 放在 <head>：第一次畫之前就掛好標記 */
export const POWER_SAVE_BOOT_SCRIPT = `try{if(localStorage.getItem("${POWER_SAVE_KEY}")==="1")document.documentElement.setAttribute("data-power-save","")}catch(e){}`;
