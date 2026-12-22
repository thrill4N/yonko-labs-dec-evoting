FROM node:22-alpine AS build

WORKDIR /workspace/analyst-dashboard
COPY analyst-dashboard/package.json analyst-dashboard/package-lock.json ./
RUN npm ci
COPY analyst-dashboard/ ./
COPY voter-portal/src/ ../voter-portal/src/
RUN npm run build

FROM nginx:1.27-alpine
ENV NGINX_ENVSUBST_FILTER=^API_UPSTREAM$
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /workspace/analyst-dashboard/dist /usr/share/nginx/html
EXPOSE 80
