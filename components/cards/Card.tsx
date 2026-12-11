'use client'

import { Component, Fragment, type ReactNode } from 'react'
import { ExternalLink, ImageOff } from 'lucide-react'
import { cardOf, type Chart, type Node, type Rich, type Spec } from '@/lib/cards'
import { TINTS } from '@/lib/tint'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/parade/button'
import { Card as Frame, CardContent, CardDescription, CardTitle } from '@keystoneui/react/card'
import { DescriptionList, DescriptionListDetails, DescriptionListItem, DescriptionListTerm } from '@keystoneui/react/description-list'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@keystoneui/react/table'

// A card from a json-render spec, drawn by parade's own pieces. lib/cards.ts has already reduced the spec to
// what each piece needs, as text: here nothing is spread onto an element, and no style comes from a spec.

/** The colours a chart takes, in order: the rail's agent tints, so a chart sits in the same palette. Read from them,
 *  not restated, starting at the blue. */
const colour = (index: number): string => TINTS[(index + 1) % TINTS.length]!

/** A link in a card opens elsewhere, and its click stays off a channel's row, which would open the thread. */
const away = { target: '_blank', rel: 'noreferrer', onClick: (event: React.MouseEvent) => event.stopPropagation() } as const

function Words({ text }: { text: Rich[] }) {
  return text.map((piece, index) => {
    switch (piece.kind) {
      case 'text':
        return <Fragment key={index}>{piece.text}</Fragment>
      case 'bold':
        return <strong key={index} className="font-semibold">{piece.text}</strong>
      case 'italic':
        return <em key={index}>{piece.text}</em>
      case 'code':
        return <code key={index}>{piece.text}</code>
      case 'link':
        return <a key={index} href={piece.url} {...away}>{piece.text}</a>
    }
  })
}

function Plot({ chart }: { chart: Chart }) {
  if (chart.kind === 'pie') {
    const total = chart.segments.reduce((sum, segment) => sum + segment.value, 0) || 1
    let angle = -Math.PI / 2
    return (
      <div className="flex items-center gap-4">
        <svg viewBox="-1 -1 2 2" className="size-24 flex-none" role="img" aria-label={chart.title || 'Pie chart'}>
          {chart.segments.map((segment, index) => {
            const turn = (segment.value / total) * Math.PI * 2
            const from = [Math.cos(angle), Math.sin(angle)]
            angle += turn
            const to = [Math.cos(angle), Math.sin(angle)]
            if (turn >= Math.PI * 2 - 1e-9) return <circle key={index} r="1" fill={colour(index)} />
            return <path key={index} d={`M0 0L${from[0]} ${from[1]}A1 1 0 ${turn > Math.PI ? 1 : 0} 1 ${to[0]} ${to[1]}Z`} fill={colour(index)}><title>{`${segment.label}: ${segment.value}`}</title></path>
          })}
        </svg>
        <ul className="flex min-w-0 flex-col gap-1 text-sm">
          {chart.segments.map((segment, index) => (
            <li key={index} className="flex items-center gap-2">
              <i className="size-2.5 flex-none rounded-sm" style={{ background: colour(index) }} />
              <span className="truncate">{segment.label}</span>
              <span className="text-muted-foreground tabular-nums">{Math.round((segment.value / total) * 100)}%</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  const width = 520
  const height = 130
  const count = Math.max(1, chart.categories.length, ...chart.series.map((one) => one.values.length))
  const top = Math.max(1, ...chart.series.flatMap((one) => one.values))
  const y = (value: number) => height - (Math.max(0, value) / top) * height
  const band = width / count
  const x = (index: number) => (count === 1 ? width / 2 : (index / (count - 1)) * width)
  return (
    <div className="flex flex-col gap-1.5">
      <svg viewBox={`-4 -6 ${width + 8} ${height + 26}`} className="w-full" role="img" aria-label={chart.title || `${chart.kind} chart`}>
        <line x1="0" x2={width} y1={height} y2={height} stroke="var(--border)" />
        {chart.kind === 'bar'
          ? chart.series.map((one, which) =>
              one.values.map((value, index) => {
                const wide = (band * 0.7) / chart.series.length
                return (
                  <rect key={`${which}-${index}`} x={index * band + band * 0.15 + which * wide} y={y(value)} width={Math.max(1, wide - 1)} height={height - y(value)} rx="2" fill={colour(which)}>
                    <title>{`${chart.categories[index] ?? ''}: ${value}`}</title>
                  </rect>
                )
              }),
            )
          : chart.series.map((one, which) => <polyline key={which} points={one.values.map((value, index) => `${x(index)},${y(value)}`).join(' ')} fill="none" stroke={colour(which)} strokeWidth="2" />)}
        {chart.categories.map((name, index) => (
          <text key={index} x={chart.kind === 'bar' ? (index + 0.5) * band : x(index)} y={height + 17} textAnchor="middle" fontSize="11" fill="var(--muted-foreground)">{name}</text>
        ))}
      </svg>
      {chart.series.length > 1 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {chart.series.map((one, index) => (
            <li key={index} className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm" style={{ background: colour(index) }} />{one.name}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Piece({ node }: { node: Node }): ReactNode {
  const children = 'children' in node ? node.children.map((child, index) => <Piece key={index} node={child} />) : null
  switch (node.type) {
    case 'Card':
      return (
        <div className="flex flex-col gap-2.5">
          {(node.title || node.subtitle) && (
            <div className="flex flex-col gap-0.5">
              {node.title && <CardTitle>{node.title}</CardTitle>}
              {node.subtitle && <CardDescription>{node.subtitle}</CardDescription>}
            </div>
          )}
          {children}
        </div>
      )
    case 'Section':
      return <div className="flex flex-col gap-2">{children}</div>
    case 'Actions':
      return <div className="flex flex-wrap gap-1.5">{children}</div>
    case 'Text':
      return <p className={cn('whitespace-pre-line', node.style === 'bold' && 'font-semibold', node.style === 'muted' && 'text-sm text-muted-foreground')}><Words text={node.text} /></p>
    case 'Fields':
      return <DescriptionList size="sm" variant="card">{children}</DescriptionList>
    case 'Field':
      return (
        <DescriptionListItem>
          <DescriptionListTerm>{node.label}</DescriptionListTerm>
          <DescriptionListDetails>{node.value}</DescriptionListDetails>
        </DescriptionListItem>
      )
    case 'Table':
      return (
        <Table>
          {node.caption && <TableCaption>{node.caption}</TableCaption>}
          {node.headers.length > 0 && (
            <TableHeader>
              <TableRow>{node.headers.map((name, index) => <TableHead key={index} style={{ textAlign: node.align[index] }}>{name}</TableHead>)}</TableRow>
            </TableHeader>
          )}
          <TableBody>
            {node.rows.map((row, at) => (
              <TableRow key={at}>{row.map((cell, index) => <TableCell key={index} className="tabular-nums" style={{ textAlign: node.align[index] }}>{cell}</TableCell>)}</TableRow>
            ))}
          </TableBody>
        </Table>
      )
    case 'Divider':
      return <hr className="border-border" />
    case 'Chart':
      return (
        <figure className="flex flex-col gap-1.5">
          {node.chart.title && <figcaption className="text-sm font-medium">{node.chart.title}</figcaption>}
          <Plot chart={node.chart} />
        </figure>
      )
    case 'LinkButton':
      return <a href={node.url} {...away} className={cn(buttonVariants({ variant: 'outline', size: 'xs', shape: 'pill' }), 'w-fit no-underline')}>{node.label} <ExternalLink data-icon="inline-end" /></a>
    case 'Image':
      return <span className="flex items-center gap-1.5 text-sm text-muted-foreground italic"><ImageOff className="size-3.5" aria-hidden /> {node.alt}</span>
  }
}

/** A card that throws as it draws falls back to what was written: its fence, as code. */
class Fallback extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** A json-render spec as a card. One whose root parade doesn't draw shows as its fence. */
export function Card({ spec, fallback }: { spec: Spec; fallback: ReactNode }) {
  const node = cardOf(spec)
  if (!node) return fallback
  return (
    <Fallback fallback={fallback}>
      <Frame size="xs" variant="outline" className="my-2 max-w-xl bg-raise/50 whitespace-normal">
        <CardContent>
          <Piece node={node} />
        </CardContent>
      </Frame>
    </Fallback>
  )
}
