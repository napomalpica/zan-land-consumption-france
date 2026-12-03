/**
 * Module graphique (Chart.js) — 100 % en français.
 * Gère :
 * 1) La répartition par usage (Habitat / Activité / Mixte)
 * 2) Le comparateur équitable (Commune vs Département vs Même typologie)
 * 3) La trajectoire annuelle 2011–2021 + rythme cible ZAN -50 % (Mode Expert)
 */

import { ANNUAL_LABELS_11_21, formatFr, typologyLabel } from './zanMetrics.js';

let usageChart = null;
let compareChart = null;
let annualChart = null;

function destroyIfExists(chart) {
  if (chart) chart.destroy();
}

export function renderUsageChart(canvasId, { habitatHa, activiteHa, mixteHa }) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === 'undefined') return;
  destroyIfExists(usageChart);

  const values = [
    Math.max(0, Number(habitatHa) || 0),
    Math.max(0, Number(activiteHa) || 0),
    Math.max(0, Number(mixteHa) || 0)
  ];
  const total = values.reduce((a, b) => a + b, 0);

  usageChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Logement (Habitat)', 'Zones d\'activités', 'Mixte / Infrastructures'],
      datasets: [{
        data: total > 0 ? values : [1],
        backgroundColor: total > 0 ? ['#0F766E', '#D97706', '#64748B'] : ['#E2E8F0'],
        borderWidth: 2,
        borderColor: '#FFFFFF'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 11, font: { size: 11, family: 'Inter' }, color: '#1E293B', padding: 10 }
        },
        tooltip: {
          enabled: total > 0,
          callbacks: {
            label: (context) => {
              const v = context.parsed;
              const pct = total > 0 ? ((v / total) * 100).toFixed(1) : '0';
              return ` ${context.label} : ${formatFr(v, 2)} ha (${pct.replace('.', ',')} %)`;
            }
          }
        }
      }
    }
  });
}

export function renderComparatorChart(canvasId, { communeNom, communeHa, depNom, depMoyHa, typoCode, typoMoyHa }) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === 'undefined') return;
  destroyIfExists(compareChart);

  compareChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: [
        communeNom.length > 18 ? `${communeNom.slice(0, 17)}…` : communeNom,
        `Moy. ${depNom}`,
        `Moy. ${typologyLabel(typoCode)}`
      ],
      datasets: [{
        label: 'Consommation ENAF 2011–2021 (ha)',
        data: [communeHa, depMoyHa, typoMoyHa],
        backgroundColor: ['#0F766E', '#475569', '#D97706'],
        borderRadius: 6,
        barThickness: 24
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => ` ${formatFr(c.parsed.x, 2)} ha sur 2011–2021`
          }
        }
      },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: '#F1F5F9' },
          ticks: { font: { size: 10.5 }, color: '#334155' },
          title: { display: true, text: 'Hectares consommés (2011–2021)', font: { size: 10.5, weight: '600' }, color: '#334155' }
        },
        y: {
          grid: { display: false },
          ticks: { font: { size: 11, weight: '600' }, color: '#0F172A' }
        }
      }
    }
  });
}

export function renderAnnualTrajectoryChart(canvasId, { annHab = [], annAct = [], annTot = [], enveloppe2031Ha = 0 }) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === 'undefined') return;
  destroyIfExists(annualChart);

  const hasSeries = Array.isArray(annTot) && annTot.length === 10;
  const hab = hasSeries ? annHab : Array(10).fill(0);
  const act = hasSeries ? annAct : Array(10).fill(0);
  const mix = hasSeries ? annTot.map((t, i) => Math.max(0, Number((t - (hab[i] || 0) - (act[i] || 0)).toFixed(2)))) : Array(10).fill(0);
  const rythmeCibleAnnuel = Number((enveloppe2031Ha / 10).toFixed(2));

  annualChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: ANNUAL_LABELS_11_21,
      datasets: [
        {
          label: 'Habitat',
          data: hab,
          backgroundColor: '#0F766E',
          stack: 'conso'
        },
        {
          label: 'Activité',
          data: act,
          backgroundColor: '#D97706',
          stack: 'conso'
        },
        {
          label: 'Mixte / Autre',
          data: mix,
          backgroundColor: '#94A3B8',
          stack: 'conso'
        },
        {
          type: 'line',
          label: `Rythme cible ZAN (${formatFr(rythmeCibleAnnuel, 2)} ha/an)`,
          data: Array(10).fill(rythmeCibleAnnuel),
          borderColor: '#E11D48',
          borderWidth: 2.2,
          borderDash: [5, 4],
          pointRadius: 0,
          fill: false
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 10, font: { size: 10.5 }, color: '#334155', padding: 8 }
        },
        tooltip: {
          callbacks: {
            label: (c) => ` ${c.dataset.label} : ${formatFr(c.parsed.y, 2)} ha`
          }
        }
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          ticks: { font: { size: 9.5 }, color: '#475569' }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: '#F1F5F9' },
          ticks: { font: { size: 10 }, color: '#475569' },
          title: { display: true, text: 'ha / an', font: { size: 10 }, color: '#475569' }
        }
      }
    }
  });
}
