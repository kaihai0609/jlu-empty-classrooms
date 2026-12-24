import {createRelay} from '../server/relay.mjs';
export const config={path:'/api/*',rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:90}};

export default createRelay();

