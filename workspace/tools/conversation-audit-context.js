'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();
function installToolAudit(gateway, store) {
  const execute = gateway.executeTool.bind(gateway);
  gateway.executeTool = async (tool,args,authority) => {
    const receipt = context.getStore()?.receipt;
    if (!receipt) return execute(tool,args,authority);
    store.control(receipt.root,receipt.taskId,'tool.requested',{requestId:receipt.requestId,tool,args,authority});
    try {
      const result=await execute(tool,args,authority);
      store.control(receipt.root,receipt.taskId,'tool.result',{requestId:receipt.requestId,tool,result});
      return result;
    } catch(error) {
      store.control(receipt.root,receipt.taskId,'tool.error',{requestId:receipt.requestId,tool,error:error.message});
      throw error;
    }
  };
}
module.exports={context,installToolAudit};
