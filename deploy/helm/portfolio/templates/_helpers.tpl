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

{{- /*
REDIS_PASSWORD and REDIS_URL for a Redis client. Call with (list $ "<redis://url>" <indent>).
With db.auth.secretName set, the URL becomes redis://:$(REDIS_PASSWORD)@host..., which the
kubelet expands from the variable defined just before it.
*/ -}}
{{- define "portfolio.redisEnv" -}}
{{- $root := index . 0 -}}
{{- $url := index . 1 -}}
{{- with $root.Values.db.auth }}
{{- if .secretName }}
{{- if not (hasPrefix "redis://" $url) }}{{ fail (printf "db.auth needs a redis:// URL, got %s" $url) }}{{ end }}
- name: REDIS_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ .secretName | quote }}
      key: {{ .secretKey | quote }}
- name: REDIS_URL
  value: {{ printf "redis://:$(REDIS_PASSWORD)@%s" (trimPrefix "redis://" $url) | quote }}
{{- else }}
- name: REDIS_URL
  value: {{ $url | quote }}
{{- end }}
{{- end }}
{{- end -}}
