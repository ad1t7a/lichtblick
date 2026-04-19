// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

/**
 * Simple bitstream reader for AV1 OBU payloads.
 * Unlike the H.264 bitstream reader, this does NOT remove emulation prevention bytes —
 * AV1 OBU payloads do not use that mechanism.
 */
export class Bitstream {
  #ptr: number = 0;
  readonly #buffer: Uint8Array;

  public constructor(buffer: Uint8Array) {
    this.#buffer = buffer;
  }

  /**
   * Read n bits as an unsigned integer (big-endian, MSB first).
   */
  public u(n: number): number {
    let val = 0;
    for (let i = 0; i < n; i++) {
      const byteOffset = this.#ptr >> 3;
      const bitOffset = 7 - (this.#ptr & 7);
      if (byteOffset >= this.#buffer.length) {
        throw new Error("AV1 Bitstream exhausted");
      }
      val = (val << 1) | ((this.#buffer[byteOffset]! >> bitOffset) & 1);
      this.#ptr++;
    }
    return val;
  }

  /**
   * Read an AV1 uvlc()-encoded unsigned variable-length integer.
   * Used for num_ticks_per_picture_minus_1 inside timing_info().
   */
  public uvlc(): number {
    let leadingZeros = 0;
    while (true) {
      const done = this.u(1);
      if (done === 1) {
        break;
      }
      leadingZeros++;
      if (leadingZeros === 32) {
        // Per AV1 spec: 32 leading zeros → return (1 << 32) - 1.
        // The trailing 1-bit is not consumed here in valid bitstreams.
        return 0xffffffff >>> 0;
      }
    }
    const value = this.u(leadingZeros);
    return (value + (1 << leadingZeros) - 1) >>> 0;
  }
}
