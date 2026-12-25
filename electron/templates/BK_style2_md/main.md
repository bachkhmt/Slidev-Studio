---
assignment: "ASSIGNMENT"
report-title: "{{REPORT_TITLE}}"
course: "[Course name]"
course-code: "[Course code]"
major: "[Major]"
class: "[Class]"
group: "[Group]"
supervisor: "[Supervisor]"
date: "[Month Year]"
logo: "image/hcmut.png"
students:
  - name: "{{AUTHOR}}"
    id: "[Student ID]"
    first: true
  - name: "[Student name 2]"
    id: "[Student ID]"
  - name: "[Student name 3]"
    id: "[Student ID]"
---

# Problem Definition

## Problem Statement

[State the problem, its scope, and the expected outcome.]

## Data Description

[Describe the data sources, time range, variables, and units.]

# Methodology

[Describe the preparation steps, proposed method, and evaluation protocol.]

```{=latex}
\begin{equation}
  \mathrm{RMSE} = \sqrt{\frac{1}{N}\sum_{i=1}^{N}(y_i-\hat{y}_i)^2}
  \label{eq:sample}
\end{equation}
```

[Use Equation \ref{eq:sample} as an example of a numbered formula.]

# Evaluation

[Summarize results. Refer to Table \ref{tab:sample} and Figure \ref{fig:sample} in the text.]

```{=latex}
\begin{table}[H]
\centering
\small
\caption{[Table caption]}
\label{tab:sample}
\begin{tabular}{lrr}
\toprule
\textbf{Method} & \textbf{Metric A} & \textbf{Metric B} \\
\midrule
{[Baseline]} & [Value] & [Value] \\
{[Proposed method]} & [Value] & [Value] \\
\bottomrule
\end{tabular}
\end{table}

\begin{figure}[H]
\centering
\fbox{\parbox[c][38mm][c]{0.75\linewidth}{\centering [Figure placeholder]}}
% Replace the framed box with \includegraphics[width=0.9\linewidth]{image/[file]}
\caption{[Figure caption]}
\label{fig:sample}
\end{figure}
```

# Discussion

[Explain the findings, limitations, and possible improvements.]

# Conclusion

[State the main conclusion and cite relevant work \cite{sample-reference}.]
