import {app} from './app';
if(process.env['FUNCTIONS_EMULATOR']!=='true'&&!process.env['FUNCTION_TARGET']){const port=Number(process.env['PORT']||8080);const host=process.env['K_SERVICE']?'0.0.0.0':'localhost';app.listen(port,host,()=>console.log(`API listening on ${host}:${port}`));}
