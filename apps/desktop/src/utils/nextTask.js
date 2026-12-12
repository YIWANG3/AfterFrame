// Resolves in a task of its own, so what is already queued (input, timers, a
// save's answer from its worker) runs first. Posted the way React's scheduler
// posts its renders and effects. Not a timer: a window that is hidden or
// covered gets its timers throttled to one a second. One channel, one message
// per waiter, answered in order.
let taskChannel = null;
const taskWaiters = [];

export function nextTask() {
  if (!taskChannel) {
    taskChannel = new MessageChannel();
    taskChannel.port1.onmessage = () => taskWaiters.shift()?.();
  }
  return new Promise((resolve) => {
    taskWaiters.push(resolve);
    taskChannel.port2.postMessage(null);
  });
}
