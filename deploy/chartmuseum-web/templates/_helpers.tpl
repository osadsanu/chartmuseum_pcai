{{- define "cmweb.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "cmweb.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else if contains (include "cmweb.name" .) .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name (include "cmweb.name" .) | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{- define "cmweb.selectorLabels" -}}
app.kubernetes.io/name: {{ include "cmweb.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "cmweb.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "cmweb.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "cmweb.secretName" -}}
{{- if .Values.chartmuseum.existingSecret }}{{ .Values.chartmuseum.existingSecret }}{{ else }}{{ include "cmweb.fullname" . }}{{ end }}
{{- end }}

{{- define "cmweb.hasCredentials" -}}
{{- if or .Values.chartmuseum.existingSecret .Values.chartmuseum.username .Values.chartmuseum.token }}true{{ end }}
{{- end }}
