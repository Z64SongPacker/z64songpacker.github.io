// Type definitions to help with parsing... because javascript doesn't have type definitions to help :c
class DataType{
    read(data, offset){ return null; }
    write(data, offset, value){ }
    size(){ return 0; }
}

// The basic types
export class BasicDataType extends DataType{
    constructor(dataType){
        super();
        this.dataType = dataType;
    }
    read(data, offset){
        return data[`get${this.dataType}`](offset);
    }
    write(data, offset, value){
        data[`set${this.dataType}`](offset, value)
    }
    size(){
        return parseInt(this.dataType.match(/\d+/g)[0]) / 8;
    }
}
export const BYTE = new BasicDataType("Uint8");
export const SHORT = new BasicDataType("Int16");
export const INT = new BasicDataType("Int32");
export const UINT = new BasicDataType("Uint32");
export const FLOAT = new BasicDataType("Float32");

// ====================================

// Convert a bitfield in with their respective properties
export class BitField extends DataType{
    constructor(properties){
        super();
        this.properties = properties;
    }

    read(data, offset){
        var object = {};
        var bitField = data[`getUint${this.totalSizeInBits}`](offset);
        var bitOffset = this.totalSizeInBits; // Read backwards, since it's big-endian
        for(const p of this.properties){
            var name = p[0];
            var sizeInBits = p[1];
            
            bitOffset -= sizeInBits;
            object[name] = (bitField >>> bitOffset) & ((1 << sizeInBits) - 1);
        }
        //console.log(`bitfield: ${bitField} = ${this.write(data, offset, object)}`);
        return object;
    }

    write(data, offset, valueObject){
        var bitField = 0;
        var bitOffset = this.totalSizeInBits; // Read backwards, since it's big-endian
        for(const p of this.properties){
            var name = p[0];
            var sizeInBits = p[1];
            var value = valueObject[name];

            bitOffset -= sizeInBits;
            var mask = ((1 << sizeInBits) - 1) << bitOffset;
            bitField = ((bitField & ~mask) | ((value << bitOffset) & mask)) >>> 0;
        }
        data[`setUint${this.totalSizeInBits}`](offset, bitField);
    }

    get totalSizeInBits(){
        return this.properties.reduce((total, current) => total + current[1], 0);
    }

    size(){
        return this.totalSizeInBits / 8;
    }
}

// An array of basic properties, the count can be a method for deferred execution
export class BasicDataArray extends DataType {
    constructor(dataType, getCount){
        super();
        this.dataType = dataType;
        this.getCount = getCount;
    }

    read(data, offset){
        var array = [];
        for(var i = 0; i < this.count; i++){
            array.push(data[`get${this.dataType}`](offset + (i * this.dataTypeSize)));
        }
        return array;
    }

    write(data, offset, valueArray){
        for(var i = 0; i < valueArray.length; i++){
            data[`set${this.dataType}`](offset + (i * this.dataTypeSize), valueArray[i]);
        }
    }
    
    size(){
        return this.count * this.dataTypeSize;
    }
    
    get dataTypeSize(){
        return parseInt(this.dataType.match(/\d+/g)[0]) / 8;
    }
    get count(){
        if(typeof this.getCount === "function") return this.getCount();
        else return this.getCount;
    }
}