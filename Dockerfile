# Serves the page already built into dist/ (npm run build). It is built on this machine, not here: the build reads the
# trophy cabinet program and the studio-systems engine from their own folders (see vite.config.js), which Docker cannot see.
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist /usr/share/nginx/html
EXPOSE 80
