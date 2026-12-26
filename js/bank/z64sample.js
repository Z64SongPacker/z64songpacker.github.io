import { Book, Loop, RomType, Sample } from "./romtypes.js";

export class Z64Sample {
    constructor(game, sample, book, loop, sampleBankId, waveform){
        this.game = game;
        this.sample = sample;
        this.book = book;
        this.loop = loop;
        this.sampleBankId = sampleBankId;
        this.waveform = waveform;
    }

    /*constructor(sampleBankId, offset, address, size, codec, book, loop, waveform){
        this.sampleBankId = sampleBankId;
        // TODO: Maybe store the full sample header? That would be more tidy I think...
        this.offset = offset; // Local bank offset
        this.address = address; // Address of the waveform on the rom
        this.size = size;
        this.codec = codec;


        this.book = book;
        this.loop = loop;

        this.waveform = waveform;
    }*/

    // Won't try to pretend I understand properly how the decoding/encoding works
    // So this is a port (aka shameless copy) of that functionality from decomp

    // Equivalent to vadpcm_dec, but using our properties...
    // https://github.com/zeldaret/oot/blob/main/tools/audio/sampleconv/src/codec/vadpcm.c#L1193
    decodeVadpcm(){
        if(this.decodedBuffer) return this.decodedBuffer;

        var coefTable = this.book.expandBook();

        var state = new Int32Array(16);
        var inPos = 0;
        var nSamples = this.loop.end;
        var frameSize = (this.sample.header.codec == 3) ? 5 : 9;

        var inputBuffer = Uint8Array.fromBase64(this.waveform);
        var outputBuffer = new Int16Array(Math.floor(inputBuffer.length / frameSize) * 16);

        for(var frameNumber = 0; frameNumber * 16 < nSamples; frameNumber++){
            var input = inputBuffer.subarray(inPos, inPos + frameSize);
            inPos += frameSize;

            // Initial decode using the standard decode
            this.decodeFrame(input, state, this.book.order, coefTable, frameSize);

            // Create a guess from that, by clamping to 16 bits
            // We copy directly to the output, since we will not do matching
            for (var i = 0; i < 16; i++){
                outputBuffer[frameNumber * 16 + i] = Math.max(-32768, Math.min(32767, state[i]));
            }
        }

        this.decodedBuffer = outputBuffer.subarray(0, Math.min(nSamples, outputBuffer.length));
        return this.decodedBuffer;
    }

    decodeFrame(frame, state, order, coefTable, frameSize){        
        var header = frame[0];
        var scale = 1 << ((header >> 4) & 0xF);
        var optimalp = (header >> 0) & 0xF;
        var ix = new Int32Array(16);

        // Unpack
        if (frameSize == 5) {
            for (var i = 0; i < 16; i += 4) {
                var c = frame[1 + i / 4];
                ix[i + 0] = (c >> 6) & 0b11;
                ix[i + 1] = (c >> 4) & 0b11;
                ix[i + 2] = (c >> 2) & 0b11;
                ix[i + 3] = (c >> 0) & 0b11;
            }
        } else {
            for (var i = 0; i < 16; i += 2) {
                var c = frame[1 + i / 2];
                ix[i + 0] = (c >> 4) & 0xF;
                ix[i + 1] = (c >> 0) & 0xF;
            }
        }

        // Sign-extend and scale
        for (var i = 0; i < 16; i++) {
            if (frameSize == 5) {
                if (ix[i] >= 2) // 2-bit sign extension
                    ix[i] -= 4;
            } else {
                if (ix[i] >= 8) // 4-bit sign extension
                    ix[i] -= 16;
            }
            ix[i] *= scale;
        }

        var coefPage = coefTable[optimalp];        

        // Matrix multiplication with FIR filter matrix associated with the book page, the matrix operates on
        // 8 samples simultaneously so this needs to be done twice for all 16 samples in the output frame.
        for (var j = 0; j < 2; j++) {
            var inVec = new Int32Array(16);

            for (var i = 0; i < order; i++){
                inVec[i] = state[(2 - j) * 8 - order + i];
            }

            for (var i = 0; i < 8; i++) {
                var ind = j * 8 + i;

                inVec[order + i] = ix[ind];
                state[ind] = this.innerProduct(order + i, coefPage[i], inVec) + ix[ind];
            }
        }
    }

    innerProduct(length, v1, v2) {
        var out = 0;
        for(var i = 0; i < length; i++){
            out += v1[i] * v2[i];
        }

        // Compute "out / 2^11", rounded down.
        return Math.floor(out / 2048);
    }

    get uniqueKey(){
        return `${this.sampleBankId}-${this.sample.sampleAddr}`;
    }

    get name(){
        return this.displayName || `Sample ${this.uniqueKey}`;
    }

    get offset(){
        return this.sample._offset;
    }

    copy(){
        const obj = Object.assign(Object.create(Object.getPrototypeOf(this)), this);
        obj.sample._offset = RomType.generateRandomOffset();
        obj.book._offset = RomType.generateRandomOffset();
        obj.loop._offset = RomType.generateRandomOffset();
        obj.sample.book = obj.book._offset;
        obj.sample.loop = obj.loop._offset;
        return obj;
    }

    static fromJSON(data){
        const obj = Object.create(this.prototype);
        for(const [key, value] of Object.entries(data)){
            if(key == "sample") obj.sample = Sample.fromJSON(value);
            else if(key == "book") obj.book = Book.fromJSON(value);
            else if(key == "loop") obj.loop = Loop.fromJSON(value);
            //else if(key == "decodedBuffer") obj.decodedBuffer = new Int32Array(value);
            else if(key != "offset") obj[key] = value;
        }
        return obj;
    }

    toJSON(){
        const json = { ...this };
        delete json.decodedBuffer; // The buffer must be recalculated every reload
        return json;
    }
}