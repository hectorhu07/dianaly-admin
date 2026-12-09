const apiOrigin=process.env.API_INTERNAL_URL||'http://127.0.0.1:3001';
export default {
 output:'standalone',
 poweredByHeader:false,
 async rewrites(){return [{source:'/api/:path*',destination:`${apiOrigin}/api/:path*`}];},
};
