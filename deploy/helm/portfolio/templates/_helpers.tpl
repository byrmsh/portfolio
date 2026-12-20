{{- define "portfolio.appLabel" -}}
{{- default "portfolio" .Values.global.appLabel -}}
{{- end -}}

{{- define "portfolio.imageTag" -}}
{{- default "" .Values.global.imageTag -}}
{{- end -}}

{{- define "portfolio.imagePullPolicy" -}}
{{- default "" .Values.global.imagePullPolicy -}}
{{- end -}}

{{- /* https://<global.domain>, or the in-pod web origin for local installs with no domain. */ -}}
{{- define "portfolio.siteOrigin" -}}
{{- if .Values.global.domain -}}
{{- printf "https://%s" .Values.global.domain -}}
{{- else -}}
http://127.0.0.1:8080
{{- end -}}
{{- end -}}
