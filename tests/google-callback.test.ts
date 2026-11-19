import {test} from 'node:test';
import assert from 'node:assert/strict';
import {callbackFailure,callbackErrorMessage} from '../src/lib/google-callback-error';

test('OAuth diagnostics expose only approved error codes, never SDK credentials or arbitrary messages',()=>{
 const secret='must-not-appear';
 const sdk={message:secret,config:{data:secret},response:{data:{error:'invalid_client',error_description:secret}}};
 assert.equal(callbackFailure('exchange',sdk),'invalid_client');
 assert.equal(callbackFailure('exchange',{response:{data:{error:secret}}}),'exchange_failed');
 assert.equal(callbackFailure('exchange',new Error(secret)),'exchange_failed');
 assert.equal(callbackFailure('exchange',null),'exchange_failed');
 assert.equal(callbackFailure('state',sdk),'expired_flow');
 assert.equal(callbackFailure('session',sdk),'session_expired');
 assert.equal(callbackFailure('permissions',sdk),'missing_permissions');
 assert.equal(callbackFailure('save',sdk),'save_failed');
 for(const code of [null,'__proto__','constructor',secret]){assert.equal(typeof callbackErrorMessage(code),'string');assert.ok(!callbackErrorMessage(code).includes(secret));}
 assert.match(callbackErrorMessage('invalid_client'),/credenciais/);
 assert.match(callbackErrorMessage('missing_permissions'),/leitura/);
});
