#!/usr/bin/env swift
// Renders the RoadmapAssistant app icon to PNG.
//
//   swift render-icon.swift <out.png> [size]
//
// The mark is a small dependency graph — one node branching into two and
// converging on a highlighted goal node — because that is literally what a
// roadmap is in this app. Symmetric so it stays balanced at every size, and
// built from four solid dots and four strokes so it survives being drawn at
// 16pt in the Dock.

import AppKit
import CoreGraphics
import Foundation

let args = CommandLine.arguments
let outPath = args.count > 1 ? args[1] : "icon.png"
let size = args.count > 2 ? Int(args[2]) ?? 1024 : 1024

let S = CGFloat(size)
let scale = S / 1024.0

func px(_ v: CGFloat) -> CGFloat { v * scale }

guard let ctx = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else { exit(1) }

ctx.setAllowsAntialiasing(true)
ctx.interpolationQuality = .high

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(
        srgbRed: CGFloat((hex >> 16) & 0xff) / 255,
        green: CGFloat((hex >> 8) & 0xff) / 255,
        blue: CGFloat(hex & 0xff) / 255,
        alpha: a
    )
}

// Palette lifted from the web UI so the icon and the app match.
let inkTop = rgb(0x1C2430)
let inkBottom = rgb(0x0B0E13)
let edge = rgb(0x5D6E88)
let nodeIdle = rgb(0xC9D4E3)
let amber = rgb(0xF7C948)
let amberDeep = rgb(0xE0A81C)

// MARK: - Rounded-rect body
// macOS icons sit inside a squircle with generous margins rather than filling
// the canvas; these proportions match the system template.
let inset = px(100)
let body = CGRect(x: inset, y: inset, width: S - inset * 2, height: S - inset * 2)
let radius = body.width * 0.2237

let shape = CGPath(roundedRect: body, cornerWidth: radius, cornerHeight: radius, transform: nil)

ctx.saveGState()
ctx.addPath(shape)
ctx.clip()
let bg = CGGradient(
    colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
    colors: [inkTop, inkBottom] as CFArray,
    locations: [0, 1]
)!
ctx.drawLinearGradient(
    bg,
    start: CGPoint(x: 0, y: body.maxY),
    end: CGPoint(x: 0, y: body.minY),
    options: []
)
ctx.restoreGState()

// A hairline top edge keeps the tile from reading flat on dark wallpapers.
ctx.saveGState()
ctx.addPath(shape)
ctx.setStrokeColor(rgb(0xFFFFFF, 0.10))
ctx.setLineWidth(px(3))
ctx.strokePath()
ctx.restoreGState()

// MARK: - Graph
// Diamond layout: top node → two mid nodes → goal node.
let cx = S / 2
let top = CGPoint(x: cx, y: S - px(258))
let left = CGPoint(x: cx - px(214), y: S / 2)
let right = CGPoint(x: cx + px(214), y: S / 2)
let goal = CGPoint(x: cx, y: px(252))

let rIdle = px(64)
let rGoal = px(114)

ctx.setLineCap(.round)
ctx.setLineWidth(px(40))
ctx.setStrokeColor(edge)

func connect(_ a: CGPoint, _ b: CGPoint, gapA: CGFloat, gapB: CGFloat) {
    // Stop the stroke short of each node so the dots stay crisp circles rather
    // than merging into the line.
    let dx = b.x - a.x, dy = b.y - a.y
    let len = sqrt(dx * dx + dy * dy)
    let ux = dx / len, uy = dy / len
    ctx.move(to: CGPoint(x: a.x + ux * gapA, y: a.y + uy * gapA))
    ctx.addLine(to: CGPoint(x: b.x - ux * gapB, y: b.y - uy * gapB))
    ctx.strokePath()
}

connect(top, left, gapA: rIdle, gapB: rIdle)
connect(top, right, gapA: rIdle, gapB: rIdle)
connect(left, goal, gapA: rIdle, gapB: rGoal)
connect(right, goal, gapA: rIdle, gapB: rGoal)

func dot(_ p: CGPoint, _ r: CGFloat, _ color: CGColor) {
    ctx.setFillColor(color)
    ctx.fillEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
}

dot(top, rIdle, nodeIdle)
dot(left, rIdle, nodeIdle)
dot(right, rIdle, nodeIdle)

// Goal node: amber, larger, with a soft halo so it reads as the destination.
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: px(60), color: rgb(0xF7C948, 0.55))
dot(goal, rGoal, amber)
ctx.restoreGState()

// Inner ring for a bit of depth at large sizes; invisible at small ones.
ctx.setStrokeColor(amberDeep)
ctx.setLineWidth(px(10))
ctx.strokeEllipse(in: CGRect(
    x: goal.x - rGoal + px(5), y: goal.y - rGoal + px(5),
    width: (rGoal - px(5)) * 2, height: (rGoal - px(5)) * 2
))

guard let image = ctx.makeImage() else { exit(1) }
let rep = NSBitmapImageRep(cgImage: image)
rep.size = NSSize(width: size, height: size)
guard let data = rep.representation(using: .png, properties: [:]) else { exit(1) }
try! data.write(to: URL(fileURLWithPath: outPath))
print("wrote \(outPath) (\(size)x\(size))")
