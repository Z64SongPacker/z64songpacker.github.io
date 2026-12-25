import { BYTE, SHORT, INT, UINT, BitField, BasicDataType, BasicDataArray } from "./datatypes.js";

// TODO: IMPLEMENT MULTIPLES TYPES OF READERS
// 1. STATIC TYPES: The ones with static properties
// 2. SEQUENTIAL TYPES: The ones read as sequences (like envelopes) that allow more dynamic creations
// Both types should allow:
// - Constructor to build them from a bank/offset combo
// - Reading it's full size (respecting padding to 16)
// - Writing to a dataview

export function alignTo16(value){
    return Math.ceil(value / 16) * 16;
}

export class RomType {
    /**
     * @param {DataView} data - The data source we are reading to create this bank type
     * @param {number} offset - The offset where this type is located inside the data source
     * @param {RomType} parent - The bank where the information will be stored; needed to resolve offsets
     */
    constructor(data, offset, parent = null) {
        // console.log(`===============> Building ${this.constructor.name} with offset ${offset}`);
        this._offset = offset;
        var cursor = offset;

        // Process all the properties sequentially
        for(const p of this.properties){
            var name = p[0];
            var type = p[1];

            // Grab the value using the type and set it to this property
            //console.log(`Reading ${name} with offset ${cursor}`);
            var value = type.read(data, cursor);
            this[name] = value;
            //console.log(`${name} = ${value}`);

            // Resolve any offsets recursively
            if(type instanceof Offset) type.resolve(data, value, parent);

            // Move the cursor using this property's size
            cursor += type.size();
        }
    }
    write(data, offset){
        var cursor = offset;
        for(const p of this.properties){
            var name = p[0];
            var type = p[1];
            type.write(data, cursor, this[name]);
            cursor += type.size();
        }
    }
    get properties(){
        return [];
    }
    size(){
        return alignTo16(this.properties.reduce((total, current) => total + current[1].size(), 0));
    }

    // All copies asign a different offset, to avoid clashes
    // DONT FORGET to asign those offsets back!
    copy(){
        const obj = Object.assign(Object.create(Object.getPrototypeOf(this)), this);
        obj._offset = RomType.generateRandomOffset();
        return obj;
    }
    static generateRandomOffset(length = 8) {
        const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
        const array = new Uint8Array(length);
        crypto.getRandomValues(array);
        return Array.from(array, (byte) => chars[byte % chars.length]).join('');
    };

    static fromJSON(data){
        return Object.assign(Object.create(this.prototype), data);
    }
}

// =====================================


// Points to a relative offset of a specific type
export class Offset extends BasicDataType{
    constructor(referencedType){
        super("Uint32");
        this.referencedType = referencedType;
    }

    // Reads this object from the data, and adds it to the provided collection inside the main bank object
    // Also register the collection's id for future referencing
    resolve(data, offset, parent){
        // Any offset zero is considered empty
        if(offset == 0) return;

        var ReferenceType;
        if(this.referencedType == "Envelope") ReferenceType = Envelope;
        else if(this.referencedType == "Sample") ReferenceType = Sample;
        else if(this.referencedType == "Book") ReferenceType = Book;
        else if(this.referencedType == "Loop") ReferenceType = Loop;
        var collection = this.referencedType.toLowerCase() + "s"; // Pluralized name of the type

        if(!parent[collection]) parent[collection] = [];

        var id = parent[collection].findIndex(e => e._offset == offset);
        if(id < 0) {
            parent[collection].push(new ReferenceType(data, offset, parent));
            id = parent[collection].length - 1;
        }

        this.id = id;
    }
}

// Inline combination of sample offset and tuning
class TunedSample extends Offset{
    constructor(){
        super("Sample");
    }
    read(data, offset){
        return {
          "sample": data.getUint32(offset),
          "tuning": data.getFloat32(offset + 4) 
        };
    }
    write(data, offset, value){
        data.setUint32(offset, value.sample);
        data.setFloat32(offset + 4, value.tuning);
    }
    size(){
        return 8;
    }
    resolve(data, tunedSample, parent){
        super.resolve(data, tunedSample.sample, parent);
    }
}

export const ENVELOPE = new Offset("Envelope");
export const SAMPLE = new Offset("Sample");
export const BOOK = new Offset("Book");
export const LOOP = new Offset("Loop");
export const TUNED_SAMPLE = new TunedSample();


// =====================================

export class Drum extends RomType{
    get properties(){
        return [
            ["releaseRate", BYTE], // adsrDecayIndex
            ["pan", BYTE],
            ["isRelocated", BYTE],
            ["padding", BYTE],
            ["sample", TUNED_SAMPLE],
            ["envelope", ENVELOPE]
        ];
    }
    static empty(bank){
        const drum = Object.create(this.prototype);
        drum.releaseRate = 240;
        drum.pan = 64;
        drum.sample = new TunedSample();
        drum.sample.sample = bank.z64samples[0].offset ?? null;
        drum.sample.tuning = 1;
        drum.envelope = bank.envelopes[0]._offset ?? null; // <-- ADD IF DOESN'T EXIST?
        return drum;
    }
}

export class Instrument extends RomType{
    get properties(){
        return [
            ["isRelocated", BYTE],
            ["normalRangeLo", BYTE],
            ["normalRangeHi", BYTE],
            ["releaseRate", BYTE], // adsrDecayIndex
            ["envelope", ENVELOPE],
            ["lowPitchSample", TUNED_SAMPLE],
            ["normalPitchSample", TUNED_SAMPLE],
            ["highPitchSample", TUNED_SAMPLE]
        ];
    }

    get name(){
        return this.displayName || ("Instrument 0x" + this._offset.toString(16).toUpperCase());
    }
}

// Envelopes contains an array of points: delay + arg
// They are read sequentially until a terminator is hit (which is a delay with zero or less)
// So... they can be any size, not limited to what seq64 permits
export class EnvelopePoint{
    static DISABLE = 0;
    static HANG = -1;
    static GOTO = -2;
    static RESTART = -3;
    
    constructor(delay, arg){
        this.delay = delay;
        this.arg = arg;
    }

    // audioseq range = [0 - 32767] ---> ADSR range = [0 - 1]
    get amplitude(){
        return (this.arg / 32767) ** 2;
    }

    // ntsc ticks ---> seconds
    get time(){
        const TICK = 176 / 32000;
        return Math.max(1, Math.floor(this.delay * 0.75)) * TICK;
    }
}
export class Envelope extends RomType{
    constructor(data, offset, parent){
        super(data, offset, parent);
        this.points = [];
        var cursor = offset;
        do{
            var delay = data.getInt16(cursor);
            var arg = data.getUint16(cursor + 2);
            this.points.push(new EnvelopePoint(delay, arg));
            if(delay <= 0) break;
            cursor += 4;
        } while(true);
    }
    write(data, offset){
        var cursor = offset;
        for(var point of this.points){
            //console.log(`Writing point ${point.delay} | ${point.arg}`);
            data.setInt16(cursor, point.delay);
            data.setUint16(cursor + 2, point.arg);
            cursor += 4;
        }
    }
    size(){
        return alignTo16(this.points.length * 4);
    }
    get name(){
        return this.displayName || `Envelope ${this._offset}`;
    }

    // This is just an approximation; audioseq envelopes give MUCH more liberties on how to modify the sound
    // We just extract what's more similar to map to a traditional ADSR envelope
    toADSREnvelope(){
        const peak = Math.max(...this.points.map(e => e.amplitude)); // PEAK: Max level (in percent)
        const sustain = this.points[this.points.length - 2].amplitude; // SUSTAIN: Level (in percent) of the last point aka the looping part
        const attackIndex = this.points.indexOf(peak);
        const holdEndIndex = this.points.lastIndexOf(peak);

        console.log(this.points.map(e => e.amplitude));

        var delay = 0; // DELAY: Time (in seconds) to start the attack ramp
        var attack = 0; // ATTACK: Time (in seconds) to reach peak level
        var hold = 0; // HOLD: Time (in seconds) to maintain peak level
        var decay = 0; // DECAY: Time (in seconds) to get to final sustain level

        this.points.forEach((point, i) => {
            if(point.delay < 0) return; // Ignore terminator
            //console.log(point);
            //console.log(point.amplitude + " - " + point.time);
            if(i <= attackIndex) attack += point.time; 
            else if(i <= holdEndIndex) hold += point.time; 
            else decay += point.time; 
        });

        return{
            delay: delay,
            peak: peak,
            attack: attack,
            hold: hold,
            decay: decay,
            sustain: sustain,
        }
    }

    static fromJSON(data){
        const obj = Object.create(this.prototype);
        for(const [key, value] of Object.entries(data)){
            if(key == "points") obj.points = value.map(ep => new EnvelopePoint(ep.delay, ep.arg));
            else obj[key] = value;
        }
        return obj;
    }
}

export class Sample extends RomType{
    get properties(){
        return [
            ["header", new BitField([
                ["codec", 4],
                ["medium", 2],
                ["cached", 1],
                ["isRelocated", 1],
                ["size", 24],
            ])],
            ["sampleAddr", UINT],
            ["loop", LOOP], // <-- TODO: Maybe these 2 not make them offsets, since they are SO dependant on the sample itself...
            ["book", BOOK]
        ];
    }
}

export class Loop extends RomType {
    get properties(){
        return [
            ["start", UINT],
            ["end", UINT],
            ["count", UINT],
            ["numFrames", UINT],
            ["predictorState", new BasicDataArray("Int16", () => this.count == 0 ? 0 : 16)]
        ];
    }
}

export class Book extends RomType {
    get properties(){
        return [
            ["order", INT],
            ["npredictors", INT],
            ["book", new BasicDataArray("Int16", () => 8 * this.order * this.npredictors)]
        ];
    }

    // Re-implementation of expand_codebook from the vadpcm decoder
    // https://github.com/zeldaret/oot/blob/main/tools/audio/sampleconv/src/codec/vadpcm.c#L30
    expandBook(){
        var bookData = this.book;
        var order = this.order;
        var npredictors = this.npredictors;

        var table = [];
        var cursor = 0;

        // For each page, create the associated matrix
        for(var i = 0; i < npredictors; i++){
            // (8) x (order+8) matrix... Need to create it this way because javascript :P
            var tableEntry = Array.from({ length: 8 }, () => new Int32Array(order + 8));

            // Fill the first columns of the FIR filter matrix, up to the "order" column
            for (var j = 0; j < order; j++) {
                for (var k = 0; k < 8; k++){
                    tableEntry[k][j] = bookData[cursor];
                    cursor++;
                }
            }

            // For each row fill except the first in the "order" column
            for (var k = 1; k < 8; k++) {
                tableEntry[k][order] = tableEntry[k - 1][order - 1];
            }

            // Place the 1.0 in the first row of the "order" column
            tableEntry[0][order] = 1 << 11; // 1.0 in qs4.11 fixed point

            // Fill the remaining columns as a shifted-down copy of the previous column, adding 0s as-needed.
            for (var k = 1; k < 8; k++) {
                var j = 0;
                for (; j < k; j++){
                    tableEntry[j][k + order] = 0;
                }
                for (; j < 8; j++){
                    tableEntry[j][k + order] = tableEntry[j - k][order];
                }
            }

            table.push(tableEntry);
        }
        return table;
    }
}


// ========================

export class AudioTableEntry extends RomType{
    get properties(){
        return [
            ["offset", UINT],
            ["entrySize", UINT],
            ["medium", BYTE],
            ["cachePolicy", BYTE],
            ["data1hi", BYTE],
            ["data1lo", BYTE],
            ["data2hi", BYTE],
            ["data2lo", BYTE],
            ["data3", SHORT],
        ];
    }

    constructor(data, offset, parent){
        super(data, offset, parent);
        this.meta = new Uint8Array(data.buffer, data.byteOffset + offset + 8, 8);
    }
}

